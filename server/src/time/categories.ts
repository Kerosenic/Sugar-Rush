// Time-log categories: 9 built-in (including the system 'Skipped' one) plus user-defined.
// Built-in categories can change name, color, default bucket and common titles, and can be reset to defaults. They cannot have their primary colors changed (those anchor color mixing and primary-color stats),
// so "deleting" one archives it: gone from quick capture, still shown in history; a reset brings it back.
// Custom categories pick their primary-color weights; they can be deleted only while no entry uses them, otherwise they are archived (gone from quick capture, still shown in history).
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { bucket } from './model.ts';

export type Category = {
	id: string; name: string; color: string; weights: number[]; bucket: z.infer<typeof bucket>; titles: string[];
	builtin: boolean; system: boolean; archived: boolean;
};
type Def = Omit<Category, 'builtin' | 'system' | 'archived'>;

export const SKIPPED = 'skipped';
const DEFAULTS: Def[] = [
	{ id: 'growth', name: 'Mind / Growth', color: '#4A90E2', weights: [1,0,0], bucket: 'discretionary', titles: ['Reading','Coding','Class','Study'] },
	{ id: 'connection', name: 'Connection / Friends', color: '#F5B74F', weights: [0,1,0], bucket: 'discretionary', titles: ['Chatting','Family time','Club'] },
	{ id: 'body', name: 'Body / Enjoyment', color: '#E86A58', weights: [0,0,1], bucket: 'discretionary', titles: ['Exercise','Walk','Movie'] },
	{ id: 'together', name: 'Co-create / Learn Together', color: '#82AC89', weights: [.5,.5,0], bucket: 'discretionary', titles: ['Study together','Rehearsal','Discussion'] },
	{ id: 'social', name: 'Play Together / Meals', color: '#EB9654', weights: [0,.5,.5], bucket: 'discretionary', titles: ['Meal together','Outing'] },
	{ id: 'creative', name: 'Flow / Creation', color: '#A38AC4', weights: [.5,0,.5], bucket: 'discretionary', titles: ['Writing','Drawing','Music'] },
	{ id: 'maintenance', name: 'Sleep / Maintenance', color: '#E5E7EB', weights: [0,0,0], bucket: 'necessary', titles: ['Sleep','Commute','Meal','Wash up','Break / Transition'] },
	{ id: 'stolen', name: 'Stolen Time', color: '#D93848', weights: [0,0,0], bucket: 'stolen', titles: ['Doomscrolling','Short videos'] },
	// Skipped: periods you forgot to log or do not want to log. They occupy the timeline (no longer counted as gaps) but enter no statistics, and are hidden from the category editor
	{ id: SKIPPED, name: 'Skipped', color: '#D1D5DB', weights: [0,0,0], bucket: 'necessary', titles: [] }
];
const builtinIds = new Set(DEFAULTS.map((c) => c.id));
const MAX_CUSTOM = 24;
// Category primary colors: sum to 1, or all 0 (neutral, excluded from primary-color stats)
const weights = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)])
	.refine((w) => w.every((v) => v === 0) || Math.abs(w[0] + w[1] + w[2] - 1) < 0.00001, 'Primary-color weights must sum to 1, or all be 0');

const editable = z.strictObject({
	name: z.string().trim().min(1, 'Category name cannot be empty').max(40),
	color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color must be #RRGGBB'),
	bucket,
	titles: z.array(z.string().trim().min(1).max(80)).max(20).refine((a) => new Set(a).size === a.length, 'Duplicate common titles')
});
export const categoryInput = editable.extend({ weights: weights.optional(), archived: z.boolean().optional() });
const stored = editable.partial().extend({ weights: weights.optional(), archived: z.boolean().optional() });
export const categoryBackup = stored.extend({ id: z.string().min(1).max(64).regex(/^[\w-]+$/) });

function rows(db: DatabaseSync) {
	return db.prepare('SELECT id, data FROM time_category ORDER BY rowid').all()
		.map((r) => ({ id: String(r.id), ...stored.parse(JSON.parse(String(r.data))) }));
}

export function listCategories(db: DatabaseSync): Category[] {
	const saved = rows(db);
	const byId = new Map(saved.map((r) => [r.id, r]));
	const builtins = DEFAULTS.map((d) => {
		const { weights: _w, archived, ...o } = byId.get(d.id) ?? {};
		return { ...d, ...o, id: d.id, builtin: true, system: d.id === SKIPPED, archived: d.id !== SKIPPED && (archived ?? false) };
	});
	const custom = saved.filter((r) => !builtinIds.has(r.id)).map((r) => ({
		name: r.name ?? 'Untitled', color: r.color ?? '#9CA3AF', bucket: r.bucket ?? 'discretionary', titles: r.titles ?? [],
		weights: r.weights ?? [0,0,0], id: r.id, builtin: false, system: false, archived: r.archived ?? false
	}));
	// 'Skipped' goes last; the frontend assigns keyboard letters to quick-capture categories by index
	return [...builtins.filter((c) => !c.system), ...custom, ...builtins.filter((c) => c.system)];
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
	if (listCategories(db).filter((c) => !c.builtin).length >= MAX_CUSTOM) throw badRequest(`At most ${MAX_CUSTOM} custom categories`);
	const id = 'c-' + randomUUID().slice(0, 8);
	put(db, id, { ...input, weights: input.weights ?? [0,0,0], archived: input.archived ?? false });
	return findCategory(db, id)!;
}

export function updateCategory(db: DatabaseSync, id: string, input: z.infer<typeof categoryInput>) {
	const current = findCategory(db, id);
	if (!current || current.system) throw notFound('Category');
	if (current.builtin) {
		if (input.weights && input.weights.some((w, i) => w !== current.weights[i])) throw badRequest('Built-in category primary colors cannot be changed');
		if (input.archived && !current.archived) keepOneActive(db, id);
		const { name, color, bucket, titles, archived } = input;
		put(db, id, { name, color, bucket, titles, ...(archived ? { archived } : {}) });
	} else {
		if (input.weights && !input.weights.some(Boolean) && current.weights.some(Boolean)) {
			const mixedEntry = db.prepare(`SELECT 1 FROM time_entry
				WHERE json_extract(data, '$.category_id') = ? AND json_type(data, '$.custom_weights') = 'array' LIMIT 1`).get(id);
			if (mixedEntry) throw conflict('CATEGORY_IN_USE', 'An existing entry overrides the primary colors; restore the preset in the review screen first, then switch to a neutral category');
		}
		const archived = input.archived ?? current.archived;
		if (archived && !current.archived) keepOneActive(db, id);
		put(db, id, { ...input, weights: input.weights ?? current.weights, archived });
	}
	return findCategory(db, id)!;
}

/** Built-in: reset to defaults (which also restores an archived one); custom: delete only when unused */
export function removeCategory(db: DatabaseSync, id: string) {
	const current = findCategory(db, id);
	if (!current || current.system) throw notFound('Category');
	if (!current.builtin) {
		const n = usage(db, id);
		if (n) throw conflict('CATEGORY_IN_USE', `${n} entries already use this category; you can archive it instead`);
		if (!current.archived) keepOneActive(db, id);
	}
	db.prepare('DELETE FROM time_category WHERE id=?').run(id);
	return current.builtin ? findCategory(db, id)! : null;
}

export function exportCategories(db: DatabaseSync) {
	return rows(db);
}

export function restoreCategories(db: DatabaseSync, list: z.infer<typeof categoryBackup>[]) {
	if (new Set(list.map(c => c.id)).size !== list.length) throw badRequest('Duplicate category IDs in the backup');
	if (list.filter(c => !builtinIds.has(c.id)).length > MAX_CUSTOM) throw badRequest(`At most ${MAX_CUSTOM} custom categories`);
	db.exec('DELETE FROM time_category');
	for (const { id, ...data } of list) {
		if (id === SKIPPED) throw badRequest('System categories cannot be overwritten');
		if (builtinIds.has(id)) {
			if (data.weights !== undefined) throw badRequest('Built-in categories only accept a restored name, color, bucket, common titles and archived flag');
		} else if (!categoryInput.safeParse(data).success) throw badRequest('A custom category in the backup is missing required fields');
		put(db, id, data);
	}
}
