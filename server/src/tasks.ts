// Task tree: field-level LWW merge, delta queries, subtree and ordering helpers
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { currentRev, nextRev } from './db.ts';
import { badRequest } from './lib/errors.ts';
import { onTaskWrite } from './game/model.ts';
import { onTaskFavorite } from './favorites.ts';

export const STATUS = ['todo', 'doing', 'done', 'cancelled', 'delayed'] as const;
export const idSchema = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
const iso = z.string().max(40).refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid time format');

/** Syncable fields; each carries its own timestamp so they never overwrite each other */
export const fieldsSchema = z
	.object({
		parent_id: idSchema.nullable(),
		pos: z.number().finite(),
		title: z.string().trim().min(1).max(500),
		status: z.enum(STATUS),
		tier: z.number().int().min(1).nullable(),
		flag: z.string().min(1).max(40).nullable(),
		note: z.string().max(5000).nullable(),
		points: z.number().int().min(0).max(100000).nullable(),
		source: z.string().max(40).nullable(),
		source_ref: z.string().max(300).nullable(),
		created_at: iso,
		completed_at: iso.nullable(),
		deleted_at: iso.nullable()
	})
	.partial()
	.strict();

export const changeSchema = z.object({ id: idSchema, updated_at: iso, fields: fieldsSchema });
export type Change = z.infer<typeof changeSchema>;

export interface TaskRow {
	id: string;
	parent_id: string | null;
	pos: number;
	title: string;
	status: string;
	tier: number | null;
	flag: string | null;
	note: string | null;
	points: number | null;
	source: string | null;
	source_ref: string | null;
	created_at: string;
	updated_at: string;
	completed_at: string | null;
	deleted_at: string | null;
	fa: string;
	rev: number;
}

/** Does not expose the internal per-field timestamps fa or rev */
export function toTask(row: TaskRow) {
	const { fa, ...t } = row;
	return t;
}

export function getTask(db: DatabaseSync, id: string): TaskRow | undefined {
	return db.prepare('SELECT * FROM task WHERE id = ?').get(id) as TaskRow | undefined;
}

/** 'T<n> ' prefix in the title: returns the tier id and strips the prefix. The caller checks the tier still exists */
export function parseTitle(title: string): { tier: number | null; title: string } {
	const m = /^ *[Tt](\d{1,3}) +(.+)$/.exec(title);
	return m ? { tier: Number(m[1]), title: m[2]!.trim() } : { tier: null, title: title.trim() };
}

/** Sort value for the end of a sibling list */
export function nextPos(db: DatabaseSync, parentId: string | null): number {
	const r = db.prepare('SELECT COALESCE(MAX(pos), 0) + 1 AS p FROM task WHERE parent_id IS ? AND deleted_at IS NULL').get(parentId) as { p: number };
	return r.p;
}

/** Ids of the task itself plus all non-deleted descendants */
export function subtreeIds(db: DatabaseSync, id: string): string[] {
	const rows = db
		.prepare(`WITH RECURSIVE s(id) AS (SELECT ? UNION SELECT t.id FROM task t JOIN s ON t.parent_id = s.id WHERE t.deleted_at IS NULL) SELECT id FROM s`)
		.all(id) as { id: string }[];
	return rows.map((r) => r.id);
}

export function changesSince(db: DatabaseSync, since: number) {
	const rows = db.prepare('SELECT * FROM task WHERE rev > ? ORDER BY rev').all(since) as unknown as TaskRow[];
	return { rev: currentRev(db), tasks: rows.map(toTask) };
}

/**
 * Apply one change (idempotent): new tasks are inserted directly; for existing tasks each field's timestamp is compared and the newer one wins.
 * Returns whether any data actually changed. Must be called inside a transaction.
 * Game awards are kept in step in the same transaction unless `opts.game` is false (backup import never touches the ledger).
 */
export function applyChange(db: DatabaseSync, ch: Change, opts: { game?: boolean } = {}): boolean {
	const game = opts.game !== false;
	const f = ch.fields as Record<string, any>;
	const ts = new Date(ch.updated_at).toISOString();
	if (f.parent_id === ch.id) throw badRequest('A task cannot be its own child');
	const row = getTask(db, ch.id);

	if (!row) {
		if (typeof f.source_ref === 'string' && db.prepare('SELECT 1 FROM task WHERE source_ref = ?').get(f.source_ref)) return false;
		if (!f.title) throw badRequest('New tasks must include a title');
		const fa: Record<string, string> = {};
		for (const k of Object.keys(f)) fa[k] = ts;
		db.prepare(
			`INSERT INTO task (id, parent_id, pos, title, status, tier, flag, note, points, source, source_ref, created_at, updated_at, completed_at, deleted_at, fa, rev)
			 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
		).run(ch.id, f.parent_id ?? null, f.pos ?? 0, f.title, f.status ?? 'todo', f.tier ?? null, f.flag ?? null, f.note ?? null, f.points ?? null, f.source ?? null, f.source_ref ?? null, f.created_at ?? ts, ts, f.completed_at ?? null, f.deleted_at ?? null, JSON.stringify(fa), nextRev(db));
		if (game) onTaskWrite(db, undefined, getTask(db, ch.id)!, false);
		return true;
	}

	const fa = JSON.parse(row.fa) as Record<string, string>;
	const sets: string[] = [];
	const vals: any[] = [];
	for (const [k, v] of Object.entries(f)) {
		if (fa[k] && fa[k] >= ts) continue;
		sets.push(`${k} = ?`);
		vals.push(v ?? null);
		fa[k] = ts;
	}
	if (!sets.length) return false;
	const updated = row.updated_at > ts ? row.updated_at : ts;
	db.prepare(`UPDATE task SET ${sets.join(', ')}, updated_at = ?, fa = ?, rev = ? WHERE id = ?`).run(...vals, updated, JSON.stringify(fa), nextRev(db), ch.id);
	const after = getTask(db, ch.id)!;
	// Only a real change of the override re-values a done task (a same-value write must not re-read the tier value)
	if (game) onTaskWrite(db, row, after, (row.points ?? null) !== (after.points ?? null));
	onTaskFavorite(db, after);
	return true;
}
