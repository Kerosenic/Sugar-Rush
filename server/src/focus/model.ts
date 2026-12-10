// Focus timer (pomodoro + stopwatch): schema, validation and data access
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { isISODate } from '../lib/time.ts';
import { badRequest } from '../lib/errors.ts';

const id = z.string().min(1).max(64).regex(/^[\w-]+$/);
export const day = z.string().refine(isISODate, 'Date must be YYYY-MM-DD');
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color must be #rrggbb');
const name = z.string().trim().min(1).max(24);
const minutes = z.number().int().min(1).max(180);

export const tierCreate = z.strictObject({ id: id.optional(), name, color });
export const tierPatch = z.strictObject({ name: name.optional(), color: color.optional() });
export const settingsSchema = z.strictObject({
	work_min: minutes, short_min: minutes, long_min: minutes,
	long_every: z.number().int().min(2).max(12), auto_start: z.boolean()
});
export const sessionSchema = z.strictObject({
	id, tier_id: id.nullable().default(null), kind: z.enum(['focus', 'stopwatch']), date: day,
	start_min: z.number().int().min(0).max(1439), duration_sec: z.number().int().min(1).max(86400)
});
export const tierStored = z.strictObject({
	id, name, color, sort: z.number().int(), deleted_at: z.string().max(40).nullable(), updated_at: z.string().max(40)
});
export const sessionStored = sessionSchema.extend({ created_at: z.string().max(40) });
export const focusBackup = z.strictObject({
	tiers: z.array(tierStored).max(1000), sessions: z.array(sessionStored).max(200000), settings: settingsSchema
});

export type Tier = { id: string; name: string; color: string; sort: number };
export type TierRow = Tier & { deleted_at: string | null; updated_at: string };
export type Settings = z.infer<typeof settingsSchema>;
export type Session = z.infer<typeof sessionStored>;

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
	const result = schema.safeParse(value);
	if (!result.success) throw badRequest(result.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' · ')).join('; '));
	return result.data;
}

export function migrateFocus(db: DatabaseSync) {
	let version = db.prepare("SELECT value FROM meta WHERE key='focus_schema'").get()?.value;
	if (version === undefined) {
		db.exec(`
			CREATE TABLE focus_tier (
				id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, sort INTEGER NOT NULL,
				deleted_at TEXT NULL, updated_at TEXT NOT NULL
			);
			CREATE TABLE focus_session (
				id TEXT PRIMARY KEY, tier_id TEXT NULL, kind TEXT NOT NULL CHECK(kind IN ('focus','stopwatch')),
				date TEXT NOT NULL, start_min INTEGER NOT NULL CHECK(start_min BETWEEN 0 AND 1439),
				duration_sec INTEGER NOT NULL CHECK(duration_sec > 0), created_at TEXT NOT NULL
			);
			CREATE INDEX idx_focus_session_date ON focus_session(date);
			CREATE INDEX idx_focus_session_tier ON focus_session(tier_id);
			CREATE TABLE focus_settings (
				id INTEGER PRIMARY KEY CHECK(id=1), work_min INTEGER NOT NULL, short_min INTEGER NOT NULL,
				long_min INTEGER NOT NULL, long_every INTEGER NOT NULL, auto_start INTEGER NOT NULL CHECK(auto_start IN (0,1))
			);
			INSERT INTO focus_settings VALUES(1,25,5,15,4,0);
			INSERT INTO meta VALUES('focus_schema',1);
		`);
		version = 1;
	}
	if (version !== 1) throw new Error('Cannot open a focus database from a newer version');
}

export function settings(db: DatabaseSync): Settings {
	const r = db.prepare('SELECT work_min,short_min,long_min,long_every,auto_start FROM focus_settings WHERE id=1').get() as Record<string, number>;
	return { work_min: r.work_min, short_min: r.short_min, long_min: r.long_min, long_every: r.long_every, auto_start: r.auto_start === 1 };
}
export function saveSettings(db: DatabaseSync, s: Settings) {
	db.prepare('UPDATE focus_settings SET work_min=?,short_min=?,long_min=?,long_every=?,auto_start=? WHERE id=1')
		.run(s.work_min, s.short_min, s.long_min, s.long_every, Number(s.auto_start));
}
export function tierRows(db: DatabaseSync): TierRow[] {
	return db.prepare('SELECT id,name,color,sort,deleted_at,updated_at FROM focus_tier ORDER BY sort, id').all() as unknown as TierRow[];
}
export const asTier = (t: TierRow): Tier => ({ id: t.id, name: t.name, color: t.color, sort: t.sort });
export function activeTiers(db: DatabaseSync): Tier[] {
	return tierRows(db).filter((t) => !t.deleted_at).map(asTier);
}
export function sessions(db: DatabaseSync): Session[] {
	return db.prepare('SELECT id,tier_id,kind,date,start_min,duration_sec,created_at FROM focus_session ORDER BY date, start_min, id').all() as unknown as Session[];
}
export function insertSession(db: DatabaseSync, s: Session) {
	db.prepare('INSERT INTO focus_session(id,tier_id,kind,date,start_min,duration_sec,created_at) VALUES(?,?,?,?,?,?,?)')
		.run(s.id, s.tier_id, s.kind, s.date, s.start_min, s.duration_sec, s.created_at);
}

export function exportFocus(db: DatabaseSync) {
	return { tiers: tierRows(db), sessions: sessions(db), settings: settings(db) };
}
/** Replaces all focus data with the backup contents */
export function restoreFocus(db: DatabaseSync, f: z.infer<typeof focusBackup>) {
	db.exec('DELETE FROM focus_session; DELETE FROM focus_tier');
	const tier = db.prepare('INSERT INTO focus_tier(id,name,color,sort,deleted_at,updated_at) VALUES(?,?,?,?,?,?)');
	for (const t of f.tiers) tier.run(t.id, t.name, t.color, t.sort, t.deleted_at, t.updated_at);
	for (const s of f.sessions) insertSession(db, s);
	saveSettings(db, f.settings);
}

/** Monday..Sunday dates of the week containing `date` (calendar arithmetic only, no instants) */
export function weekOf(date: string): string[] {
	const d = new Date(date + 'T00:00:00Z');
	const offset = (d.getUTCDay() + 6) % 7;
	return Array.from({ length: 7 }, (_, i) => new Date(d.getTime() + (i - offset) * 86400000).toISOString().slice(0, 10));
}

type Totals = { today_sec: number; week_sec: number; total_sec: number; week_days: number[] };
export function stats(db: DatabaseSync, date: string) {
	const week = weekOf(date);
	const empty = (): Totals => ({ today_sec: 0, week_sec: 0, total_sec: 0, week_days: [0, 0, 0, 0, 0, 0, 0] });
	const byTier = new Map<string | null, Totals>();
	const rows = db.prepare(`SELECT tier_id, date, SUM(duration_sec) AS sec FROM focus_session
		GROUP BY tier_id, date`).all() as { tier_id: string | null; date: string; sec: number }[];
	for (const r of rows) {
		const t = byTier.get(r.tier_id) ?? empty();
		byTier.set(r.tier_id, t);
		t.total_sec += r.sec;
		if (r.date === date) t.today_sec += r.sec;
		const i = week.indexOf(r.date);
		if (i >= 0) { t.week_sec += r.sec; t.week_days[i] += r.sec; }
	}
	// Deleted tiers and their sessions are left out entirely (rows stay in the DB for backups)
	const known = new Set<string>();
	const tiers = tierRows(db).filter((t) => {
		known.add(t.id);
		return !t.deleted_at;
	}).map((t) => ({ id: t.id, name: t.name, color: t.color, ...(byTier.get(t.id) ?? empty()) }));
	// Sessions whose tier row is missing (should not happen) count as untiered
	const untiered = byTier.get(null) ?? empty();
	for (const [k, v] of byTier) {
		if (k === null || known.has(k)) continue;
		untiered.today_sec += v.today_sec; untiered.week_sec += v.week_sec; untiered.total_sec += v.total_sec;
		v.week_days.forEach((s, i) => { untiered.week_days[i] += s; });
	}
	return { date, week_start: week[0], tiers, untiered };
}
