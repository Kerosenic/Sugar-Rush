// Time-log categories: one per task tier (live-linked: name and color are the tier's), built-in ones (Sleep / Maintenance,
// Untiered and the system 'Skipped' one) plus user-defined.
// Time buckets belong to entries, not categories.
// Tier categories store their common titles and archived flag here
// under id `tier-<n>`, while renaming or recoloring one renames or recolors the task tier itself.
// Built-in categories can change name, color and common titles, and can be reset to defaults.
// "Deleting" one archives it: gone from quick capture, still shown in history; a reset brings it back.
// Custom categories can be deleted only while no entry uses them, otherwise they are archived (gone from quick capture, still shown in history).
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { listTiers } from '../taxonomy.ts';
import { REMOVED_CATEGORIES } from './model.ts';

export type Category = {
	id: string; name: string; color: string; titles: string[];
	builtin: boolean; system: boolean; archived: boolean;
	/** Task tier this category follows (tier categories only) */
	tier?: number;
};
type Def = Omit<Category, 'builtin' | 'system' | 'archived'>;

export const SKIPPED = 'skipped';
export const UNTIERED = 'untiered';
export const tierCategoryId = (tier: number) => `tier-${tier}`;
const TIER_ID = /^tier-(\d+)$/;
/** The task tier id behind a tier category id, or null */
export const categoryTier = (id: string) => { const m = TIER_ID.exec(id); return m ? Number(m[1]) : null; };
const DEFAULTS: Def[] = [
	{ id: 'maintenance', name: 'Sleep / Maintenance', color: '#E5E7EB', titles: ['Sleep','Commute','Meal','Wash up','Break / Transition'] },
	// Timer runs with no tier and no task are logged here
	{ id: UNTIERED, name: 'Untiered', color: '#9CA3AF', titles: [] },
	// Skipped: periods you forgot to log or do not want to log. They occupy the timeline (no longer counted as gaps) but enter no statistics, and are hidden from the category editor
	{ id: SKIPPED, name: 'Skipped', color: '#D1D5DB', titles: [] }
];
const builtinIds = new Set(DEFAULTS.map((c) => c.id));
const MAX_CUSTOM = 24;

const editable = z.strictObject({
	name: z.string().trim().min(1, 'Category name cannot be empty').max(40),
	color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color must be #RRGGBB'),
	titles: z.array(z.string().trim().min(1).max(80)).max(20).refine((a) => new Set(a).size === a.length, 'Duplicate common titles')
});
// Still sent by older clients and present in older backups, then ignored: `weights` (the Growth / Connection / Body
// primary colors before schema v8) and `bucket` (a default time bucket before v7)
const legacy = z.unknown().optional().transform(() => undefined);
export const categoryInput = editable.extend({ archived: z.boolean().optional(), weights: legacy, bucket: legacy });
const stored = editable.partial().extend({ archived: z.boolean().optional(), weights: legacy, bucket: legacy });
export const categoryBackup = stored.extend({ id: z.string().min(1).max(64).regex(/^[\w-]+$/) });
type Stored = Omit<z.infer<typeof stored>, 'weights' | 'bucket'>;
const strip = <T extends { weights?: unknown; bucket?: unknown }>({ weights: _w, bucket: _b, ...rest }: T) => rest;

function rows(db: DatabaseSync) {
	return db.prepare('SELECT id, data FROM time_category ORDER BY rowid').all()
		.map((r) => ({ id: String(r.id), ...strip(stored.parse(JSON.parse(String(r.data)))) }));
}

export function listCategories(db: DatabaseSync): Category[] {
	const saved = rows(db);
	const byId = new Map(saved.map((r) => [r.id, r]));
	const tiers = listTiers(db).map((t): Category => {
		const id = tierCategoryId(t.id);
		const o: Stored = byId.get(id) ?? {};
		return {
			id, name: t.name, color: t.color, titles: o.titles ?? [],
			builtin: false, system: false, archived: o.archived ?? false, tier: t.id
		};
	});
	const builtins = DEFAULTS.map((d) => {
		const { archived, ...o } = byId.get(d.id) ?? {};
		const c = { ...d, ...o };
		return { ...c, id: d.id, builtin: true, system: d.id === SKIPPED, archived: d.id !== SKIPPED && (archived ?? false) };
	});
	const custom = saved.filter((r) => !builtinIds.has(r.id) && categoryTier(r.id) === null).map((r) => ({
		name: r.name ?? 'Untitled', color: r.color ?? '#9CA3AF', titles: r.titles ?? [],
		id: r.id, builtin: false, system: false, archived: r.archived ?? false
	}));
	// Tier categories first, in tier order; 'Skipped' goes last. The frontend assigns keyboard letters to quick-capture categories by index
	return [...tiers, ...builtins.filter((c) => !c.system), ...custom, ...builtins.filter((c) => c.system)];
}

export function findCategory(db: DatabaseSync, id: string) {
	return listCategories(db).find((c) => c.id === id);
}

function usage(db: DatabaseSync, id: string) {
	return Number(db.prepare("SELECT COUNT(*) AS n FROM time_entry WHERE json_extract(data,'$.category_id')=?").get(id)!.n);
}

/** Quick capture needs at least one usable category */
function keepOneActive(db: DatabaseSync, id: string) {
	if (!listCategories(db).some((c) => c.id !== id && !c.system && !c.archived)) throw badRequest('Keep at least one category available');
}

function put(db: DatabaseSync, id: string, data: object) {
	db.prepare('INSERT INTO time_category(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(id, JSON.stringify(data));
}

export function createCategory(db: DatabaseSync, input: z.infer<typeof categoryInput>) {
	if (listCategories(db).filter((c) => !c.builtin && c.tier === undefined).length >= MAX_CUSTOM) throw badRequest(`At most ${MAX_CUSTOM} custom categories`);
	const id = 'c-' + randomUUID().slice(0, 8);
	const data = strip(input);
	put(db, id, { ...data, archived: data.archived ?? false });
	return findCategory(db, id)!;
}

export function updateCategory(db: DatabaseSync, id: string, input: z.infer<typeof categoryInput>) {
	const current = findCategory(db, id);
	if (!current || current.system) throw notFound('Category');
	const archived = input.archived ?? current.archived;
	if (archived && !current.archived) keepOneActive(db, id);
	if (current.tier !== undefined) {
		// Name and color belong to the task tier: write them through
		if (input.name.length > 24) throw badRequest('Tier names are at most 24 characters');
		db.prepare('UPDATE task_tier SET name=?, color=? WHERE id=?').run(input.name, input.color, current.tier);
		put(db, id, { titles: input.titles, archived });
	} else {
		const { name, color, titles } = input;
		// Built-ins store only what was given, so a reset (deleting the row) restores the defaults
		put(db, id, current.builtin ? { name, color, titles, ...(archived ? { archived } : {}) } : { name, color, titles, archived });
	}
	return findCategory(db, id)!;
}

/** Built-in and tier categories: reset to defaults (which also restores an archived one); custom: delete only when unused */
export function removeCategory(db: DatabaseSync, id: string) {
	const current = findCategory(db, id);
	if (!current || current.system) throw notFound('Category');
	if (current.tier === undefined && !current.builtin) {
		const n = usage(db, id);
		if (n) throw conflict('CATEGORY_IN_USE', `${n} entries already use this category; you can archive it instead`);
		if (!current.archived) keepOneActive(db, id);
	}
	db.prepare('DELETE FROM time_category WHERE id=?').run(id);
	return current.builtin || current.tier !== undefined ? findCategory(db, id)! : null;
}

/**
 * A task tier is being deleted. Its journal entries move to an archived custom category with the tier's look and
 * settings (tier ids are reused, so a later tier must not inherit them), and its stored category settings are dropped.
 */
export function detachTierCategory(db: DatabaseSync, tier: { id: number; name: string; color: string }) {
	const id = tierCategoryId(tier.id);
	const current = findCategory(db, id);
	if (usage(db, id)) {
		const copy = 'c-' + randomUUID().slice(0, 8);
		put(db, copy, { name: tier.name, color: tier.color, titles: current?.titles ?? [], archived: true });
		db.prepare("UPDATE time_entry SET data=json_set(data,'$.category_id',?) WHERE json_extract(data,'$.category_id')=?").run(copy, id);
	}
	db.prepare('DELETE FROM time_category WHERE id=?').run(id);
}

export function exportCategories(db: DatabaseSync) {
	return rows(db);
}

/** Categories removed in v8 are skipped */
export function restoreCategories(db: DatabaseSync, list: z.infer<typeof categoryBackup>[]) {
	list = list.filter((c) => !REMOVED_CATEGORIES.includes(c.id));
	if (new Set(list.map(c => c.id)).size !== list.length) throw badRequest('Duplicate category IDs in the backup');
	if (list.filter(c => !builtinIds.has(c.id) && categoryTier(c.id) === null).length > MAX_CUSTOM) throw badRequest(`At most ${MAX_CUSTOM} custom categories`);
	db.exec('DELETE FROM time_category');
	for (const { id, ...row } of list) {
		const data = strip(row);
		if (id === SKIPPED) throw badRequest('System categories cannot be overwritten');
		if (categoryTier(id) !== null) {
			// Tier name and color come from the taxonomy section
			const { name: _n, color: _c, ...rest } = data;
			put(db, id, rest);
			continue;
		}
		if (!builtinIds.has(id) && !editable.safeParse({ name: data.name, color: data.color, titles: data.titles }).success) throw badRequest('A custom category in the backup is missing required fields');
		put(db, id, data);
	}
}
