// Rainbow jar: completed main tasks the user chose to remember forever (see docs/01-prd.md "Rainbow jar").
// A favorite is a live link to its task: it never expires by date, and it leaves only when the user removes it
// or the task stops being a completed main task (deleted, un-completed or moved under a parent).
// Only type imports from tasks.ts, so there is no runtime cycle.
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { z } from 'zod';
import { tx } from './db.ts';
import { badRequest, conflict, notFound } from './lib/errors.ts';
import { nowISO } from './lib/time.ts';
import type { TaskRow } from './tasks.ts';

/** Rainbow jar capacity: kept small on purpose so every candy in it stays special */
export const FAVORITE_MAX = 80;

const id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
const iso = z.string().max(40).refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid time format');

export const favoritesBackup = z.array(z.strictObject({ task_id: id, added_at: iso })).max(FAVORITE_MAX);
export type Favorite = { task_id: string; added_at: string };

export function migrateFavorites(db: DatabaseSync) {
	const version = (db.prepare("SELECT value FROM meta WHERE key='favorite_schema'").get() as { value: number } | undefined)?.value;
	if (version === undefined) {
		db.exec(`
			CREATE TABLE favorite (task_id TEXT PRIMARY KEY, added_at TEXT NOT NULL);
			INSERT INTO meta VALUES('favorite_schema',1);
		`);
		return;
	}
	if (version !== 1) throw new Error('Cannot open a favorites database from a newer version');
}

const eligible = (t: Pick<TaskRow, 'deleted_at' | 'status' | 'parent_id'>) => !t.deleted_at && t.status === 'done' && t.parent_id == null;

/** Called from applyChange after every task write: a task that is no longer a completed main task leaves the rainbow jar */
export function onTaskFavorite(db: DatabaseSync, after: TaskRow) {
	if (!eligible(after)) db.prepare('DELETE FROM favorite WHERE task_id=?').run(after.id);
}

export function listFavorites(db: DatabaseSync): Favorite[] {
	return db.prepare('SELECT task_id, added_at FROM favorite ORDER BY added_at, task_id').all() as Favorite[];
}

/** Drop favorites whose task is missing or no longer eligible (used after a restore) */
function prune(db: DatabaseSync) {
	db.exec(`DELETE FROM favorite WHERE task_id NOT IN (
		SELECT id FROM task WHERE deleted_at IS NULL AND status = 'done' AND parent_id IS NULL)`);
}

export function restoreFavorites(db: DatabaseSync, rows: Favorite[] | undefined) {
	if (rows) {
		db.exec('DELETE FROM favorite');
		const insert = db.prepare('INSERT OR REPLACE INTO favorite (task_id, added_at) VALUES (?, ?)');
		for (const f of rows) insert.run(f.task_id, new Date(f.added_at).toISOString());
	}
	prune(db);
}

export function favoriteRoutes(db: DatabaseSync) {
	const r = new Hono();
	const body = () => ({ favorites: listFavorites(db), max: FAVORITE_MAX });

	r.get('/', (c) => c.json(body()));

	// Idempotent: remembering a task twice keeps the original added_at.
	// Optional body { added_at } restores the original date (Undo after a remove); it cannot be in the future
	r.put('/:id', async (c) => {
		const p = id.safeParse(c.req.param('id'));
		if (!p.success) throw badRequest('Invalid task id');
		const b = z.strictObject({ added_at: iso.optional() }).safeParse(await c.req.json().catch(() => ({})));
		if (!b.success) throw badRequest('Invalid parameters', b.error.issues);
		const now = nowISO();
		const added = b.data.added_at ? new Date(b.data.added_at).toISOString() : now;
		if (added > now) throw badRequest('added_at cannot be in the future');
		tx(db, () => {
			const t = db.prepare('SELECT deleted_at, status, parent_id FROM task WHERE id = ?').get(p.data) as Pick<TaskRow, 'deleted_at' | 'status' | 'parent_id'> | undefined;
			if (!t || t.deleted_at) throw notFound('Task');
			if (!eligible(t)) throw badRequest('Only completed main tasks can go in the rainbow jar');
			if (db.prepare('SELECT 1 FROM favorite WHERE task_id = ?').get(p.data)) return;
			const n = (db.prepare('SELECT COUNT(*) AS n FROM favorite').get() as { n: number }).n;
			if (n >= FAVORITE_MAX) throw conflict('JAR_FULL', `The rainbow jar is full (${FAVORITE_MAX}). Remove a candy first.`);
			db.prepare('INSERT INTO favorite (task_id, added_at) VALUES (?, ?)').run(p.data, added);
		});
		return c.json(body());
	});

	// Idempotent: removing something that is not there is fine
	r.delete('/:id', (c) => {
		db.prepare('DELETE FROM favorite WHERE task_id = ?').run(c.req.param('id'));
		return c.json(body());
	});

	return r;
}
