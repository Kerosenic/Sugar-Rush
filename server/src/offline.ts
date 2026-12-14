// Offline days ("call offline"): whole TZ_APP calendar days the user switched off in the jar heatmap (see docs/01-prd.md
// "Offline days"). An offline day is left out of every stat (candy jar, streak, journal review, focus stats) and earns no
// game points; switching it back on restores everything. The days are plain dates, never instants.
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { z } from 'zod';
import { tx } from './db.ts';
import { badRequest } from './lib/errors.ts';
import { isISODate } from './lib/time.ts';
import { dayOffline, dayOnline } from './game/model.ts';

/** Most offline days kept (about 27 years of daily toggles); a backup holding more is rejected */
export const OFFLINE_MAX = 10000;

const day = z.string().refine(isISODate, 'Date must be YYYY-MM-DD');
export const offlineBackup = z.array(day).max(OFFLINE_MAX);

export function migrateOffline(db: DatabaseSync) {
	const version = (db.prepare("SELECT value FROM meta WHERE key='offline_schema'").get() as { value: number } | undefined)?.value;
	if (version === undefined) {
		db.exec(`
			CREATE TABLE offline_day (date TEXT PRIMARY KEY, created_at TEXT NOT NULL);
			INSERT INTO meta VALUES('offline_schema',1);
		`);
		return;
	}
	if (version !== 1) throw new Error('Cannot open an offline-days database from a newer version');
}

/** Offline dates, oldest first */
export function listOffline(db: DatabaseSync): string[] {
	return (db.prepare('SELECT date FROM offline_day ORDER BY date').all() as { date: string }[]).map((r) => r.date);
}

export const offlineSet = (db: DatabaseSync) => new Set(listOffline(db));

/** Switch one day off or back on, with its game points; idempotent (a no-op when already in that state) */
export function setOffline(db: DatabaseSync, date: string, offline: boolean) {
	const known = !!db.prepare('SELECT 1 FROM offline_day WHERE date=?').get(date);
	if (known === offline) return;
	if (offline) {
		db.prepare('INSERT INTO offline_day(date,created_at) VALUES(?,?)').run(date, new Date().toISOString());
		dayOffline(db, date);
	} else {
		db.prepare('DELETE FROM offline_day WHERE date=?').run(date);
		dayOnline(db, date);
	}
}

/** Replaces the offline days with the backup's (the points ledger comes from the backup's game block as is) */
export function restoreOffline(db: DatabaseSync, days: string[] | undefined) {
	if (!days) return;
	db.exec('DELETE FROM offline_day');
	const insert = db.prepare('INSERT OR IGNORE INTO offline_day(date,created_at) VALUES(?,?)');
	const now = new Date().toISOString();
	for (const d of days) insert.run(d, now);
}

export function offlineRoutes(db: DatabaseSync) {
	const r = new Hono();
	const body = () => ({ days: listOffline(db) });
	const date = (raw: string) => {
		const p = day.safeParse(raw);
		if (!p.success) throw badRequest('Date must be YYYY-MM-DD');
		return p.data;
	};

	r.get('/', (c) => c.json(body()));

	r.put('/:date', (c) => {
		const d = date(c.req.param('date'));
		tx(db, () => {
			const n = (db.prepare('SELECT COUNT(*) AS n FROM offline_day').get() as { n: number }).n;
			if (n >= OFFLINE_MAX && !db.prepare('SELECT 1 FROM offline_day WHERE date=?').get(d)) throw badRequest(`At most ${OFFLINE_MAX} offline days`);
			setOffline(db, d, true);
		});
		return c.json(body());
	});

	r.delete('/:date', (c) => {
		const d = date(c.req.param('date'));
		tx(db, () => setOffline(db, d, false));
		return c.json(body());
	});

	return r;
}
