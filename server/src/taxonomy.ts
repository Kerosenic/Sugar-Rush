// Tier and flag definitions: users name and color them themselves. Tiers keep numeric ids (task.tier);
// flags use stable string ids (task.flag), so renaming never rewrites tasks. Order is the `pos` column.
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { badRequest, conflict, notFound } from './lib/errors.ts';

export type Tier = { id: number; name: string; color: string; pos: number };
export type Flag = { id: string; name: string; color: string; pos: number };
export type Taxonomy = { tiers: Tier[]; flags: Flag[] };

export const MAX_TIERS = 12;
export const MAX_FLAGS = 12;

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color must be #RRGGBB');
const label = z.string().trim().min(1, 'Name cannot be empty').max(24);
const pos = z.number().finite();

export const tierInput = z.strictObject({ name: label, color, pos: pos.optional() });
export const flagInput = z.strictObject({ name: label, color, pos: pos.optional() });
export const taxonomyBackup = z.object({
	tiers: z.array(z.object({ id: z.number().int().min(1), name: label, color, pos })).max(MAX_TIERS),
	flags: z.array(z.object({ id: z.string().min(1).max(40), name: label, color, pos })).max(MAX_FLAGS)
});

const TIER_DEFAULTS: Tier[] = [
	{ id: 1, name: 'BREAK', color: '#ffb3f0', pos: 1 },
	{ id: 2, name: 'ACADEMICS/WORK', color: '#b9a8f0', pos: 2 },
	{ id: 3, name: 'CONNECTION', color: '#b3d4ff', pos: 3 },
	{ id: 4, name: 'CREATION', color: '#9ff0f5', pos: 4 },
	{ id: 5, name: 'SELF-CARE', color: '#c4f5b3', pos: 5 },
	{ id: 6, name: 'EXERCISE', color: '#fff5a8', pos: 6 },
	{ id: 7, name: 'OTHER', color: '#ffcc99', pos: 7 },
	{ id: 8, name: 'LEARNING', color: '#f5a3c4', pos: 8 }
];
const FLAG_DEFAULTS: Flag[] = [
	{ id: 'important', name: 'Important', color: '#d93848', pos: 1 },
	{ id: 'star', name: 'Starred', color: '#e8b021', pos: 2 }
];

/** Fill in the shipped defaults once; a user who deleted every tier keeps the empty list */
export function seedTaxonomy(db: DatabaseSync) {
	const tiers = db.prepare('SELECT COUNT(*) AS n FROM task_tier').get() as { n: number };
	if (!tiers.n) for (const t of TIER_DEFAULTS) db.prepare('INSERT INTO task_tier(id,name,color,pos) VALUES(?,?,?,?)').run(t.id, t.name, t.color, t.pos);
	const flags = db.prepare('SELECT COUNT(*) AS n FROM task_flag').get() as { n: number };
	if (!flags.n) for (const f of FLAG_DEFAULTS) db.prepare('INSERT INTO task_flag(id,name,color,pos) VALUES(?,?,?,?)').run(f.id, f.name, f.color, f.pos);
}

export function listTiers(db: DatabaseSync): Tier[] {
	return db.prepare('SELECT id,name,color,pos FROM task_tier ORDER BY pos, id').all() as unknown as Tier[];
}

export function listFlags(db: DatabaseSync): Flag[] {
	return db.prepare('SELECT id,name,color,pos FROM task_flag ORDER BY pos, id').all() as unknown as Flag[];
}

export function listTaxonomy(db: DatabaseSync): Taxonomy {
	return { tiers: listTiers(db), flags: listFlags(db) };
}

export function hasTier(db: DatabaseSync, id: number): boolean {
	return !!db.prepare('SELECT 1 FROM task_tier WHERE id = ?').get(id);
}

function tierInUse(db: DatabaseSync, id: number): boolean {
	return !!db.prepare('SELECT 1 FROM task WHERE tier = ? AND deleted_at IS NULL').get(id);
}

function flagInUse(db: DatabaseSync, id: string): boolean {
	return !!db.prepare('SELECT 1 FROM task WHERE flag = ? AND deleted_at IS NULL').get(id);
}

export function createTier(db: DatabaseSync, raw: z.infer<typeof tierInput>) {
	const input = tierInput.parse(raw);
	const { n } = db.prepare('SELECT COUNT(*) AS n FROM task_tier').get() as { n: number };
	if (n >= MAX_TIERS) throw badRequest(`At most ${MAX_TIERS} tiers`);
	const next = db.prepare('SELECT COALESCE(MAX(id), 0) + 1 AS id, COALESCE(MAX(pos), 0) + 1 AS pos FROM task_tier').get() as { id: number; pos: number };
	db.prepare('INSERT INTO task_tier(id,name,color,pos) VALUES(?,?,?,?)').run(next.id, input.name, input.color, input.pos ?? next.pos);
	return listTaxonomy(db);
}

export function updateTier(db: DatabaseSync, rawId: string, raw: z.infer<typeof tierInput>) {
	const input = tierInput.parse(raw);
	const id = Number(rawId);
	if (!Number.isInteger(id) || id < 1) throw badRequest('Invalid tier id');
	if (!hasTier(db, id)) throw notFound('Tier');
	db.prepare('UPDATE task_tier SET name = ?, color = ?, pos = COALESCE(?, pos) WHERE id = ?').run(input.name, input.color, input.pos ?? null, id);
	return listTaxonomy(db);
}

export function removeTier(db: DatabaseSync, rawId: string) {
	const id = Number(rawId);
	if (!Number.isInteger(id) || id < 1) throw badRequest('Invalid tier id');
	if (!hasTier(db, id)) throw notFound('Tier');
	if (tierInUse(db, id)) throw conflict('TIER_IN_USE', 'Tasks still use this tier; clear it from them first');
	db.prepare('DELETE FROM task_tier WHERE id = ?').run(id);
	// Tier ids are reused (createTier takes MAX+1), so a new tier must not inherit this one's game value
	db.prepare('DELETE FROM game_tier_points WHERE tier_id = ?').run(id);
	return listTaxonomy(db);
}

/** Readable id for a new flag, unique after a rename collision */
function flagId(db: DatabaseSync, name: string): string {
	const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'flag';
	const taken = (id: string) => !!db.prepare('SELECT 1 FROM task_flag WHERE id = ?').get(id);
	if (!taken(base)) return base;
	return `${base}-${randomUUID().slice(0, 4)}`;
}

export function createFlag(db: DatabaseSync, raw: z.infer<typeof flagInput>) {
	const input = flagInput.parse(raw);
	const { n } = db.prepare('SELECT COUNT(*) AS n FROM task_flag').get() as { n: number };
	if (n >= MAX_FLAGS) throw badRequest(`At most ${MAX_FLAGS} flags`);
	const next = db.prepare('SELECT COALESCE(MAX(pos), 0) + 1 AS pos FROM task_flag').get() as { pos: number };
	db.prepare('INSERT INTO task_flag(id,name,color,pos) VALUES(?,?,?,?)').run(flagId(db, input.name), input.name, input.color, input.pos ?? next.pos);
	return listTaxonomy(db);
}

export function updateFlag(db: DatabaseSync, id: string, raw: z.infer<typeof flagInput>) {
	const input = flagInput.parse(raw);
	if (!db.prepare('SELECT 1 FROM task_flag WHERE id = ?').get(id)) throw notFound('Flag');
	db.prepare('UPDATE task_flag SET name = ?, color = ?, pos = COALESCE(?, pos) WHERE id = ?').run(input.name, input.color, input.pos ?? null, id);
	return listTaxonomy(db);
}

export function removeFlag(db: DatabaseSync, id: string) {
	if (!db.prepare('SELECT 1 FROM task_flag WHERE id = ?').get(id)) throw notFound('Flag');
	if (flagInUse(db, id)) throw conflict('FLAG_IN_USE', 'Tasks still use this flag; clear it from them first');
	db.prepare('DELETE FROM task_flag WHERE id = ?').run(id);
	return listTaxonomy(db);
}

/** Restore from a backup: replaces both tables as a whole */
export function restoreTaxonomy(db: DatabaseSync, data: z.infer<typeof taxonomyBackup>) {
	db.exec('DELETE FROM task_tier; DELETE FROM task_flag');
	for (const t of data.tiers) db.prepare('INSERT INTO task_tier(id,name,color,pos) VALUES(?,?,?,?)').run(t.id, t.name, t.color, t.pos);
	for (const f of data.flags) db.prepare('INSERT INTO task_flag(id,name,color,pos) VALUES(?,?,?,?)').run(f.id, f.name, f.color, f.pos);
}
