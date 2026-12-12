// Game mode: points ledger, task awards and bought free time (see docs/01-prd.md "Game mode").
// Points are integer milli-points, bought time is integer seconds; the ledger is append-only and
// corrections are compensating events. Only type imports from tasks.ts, so there is no runtime cycle.
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { journalNow, nowISO, today } from '../lib/time.ts';
import { day } from '../focus/model.ts';
import type { TaskRow } from '../tasks.ts';

const id = z.string().min(1).max(64).regex(/^[\w-]+$/);
const minute = z.number().int().min(0).max(1439);
const points = z.number().int().min(0).max(100000);
/** Points per minute with at most three decimals (stored as milli-points) */
const milliAmount = (max: number) => z.number().min(0).max(max).refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6, 'At most three decimals');
const iso = z.string().max(40).refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid time format');

export const EVENT_KINDS = ['task', 'subtask', 'task_reverse', 'task_adjust', 'work', 'buy', 'spend', 'expire'] as const;
export const DEFAULT_CARRY_CAP = 100;

const settingsCore = {
	enabled: z.boolean(),
	default_points: points,
	subtask_bonus: points,
	work_rate: milliAmount(1000),
	price_per_min: milliAmount(100000),
	updated_at: iso
};
/** Most points a balance keeps into a new day; optional so older clients and backups keep working */
const carryCap = points.optional();
export const settingsInput = z.strictObject({
	...settingsCore,
	carry_cap: carryCap,
	tier_points: z.record(z.string().regex(/^\d{1,6}$/), points)
});
export const eventInput = z.discriminatedUnion('kind', [
	z.strictObject({
		id, kind: z.literal('buy'),
		minutes: z.number().int().min(5).max(600).refine((m) => m % 5 === 0, 'Minutes must be a multiple of 5'),
		cost_milli: z.number().int().min(0).max(600 * 100000 * 1000), date: day, minute
	}),
	z.strictObject({ id, kind: z.literal('spend'), seconds: z.number().int().min(1).max(86400), ref: z.string().min(1).max(100), date: day, minute })
]);
const eventStored = z.strictObject({
	id: z.string().min(1).max(80).regex(/^[\w-]+$/), kind: z.enum(EVENT_KINDS),
	points_milli: z.number().int(), bank_sec: z.number().int(), ref: z.string().max(100).nullable(),
	date: day, minute, created_at: z.string().max(40)
});
export const gameBackup = z.strictObject({
	settings: z.strictObject({ ...settingsCore, carry_cap: carryCap }),
	tier_points: z.array(z.strictObject({ tier_id: z.number().int().min(1), points })).max(1000),
	events: z.array(eventStored).max(500000),
	awards: z.array(z.strictObject({ task_id: id, event_id: eventStored.shape.id, points_milli: z.number().int() })).max(200000)
});

export type GameSettings = {
	enabled: boolean; default_points: number; subtask_bonus: number; work_rate: number; price_per_min: number; carry_cap: number;
	tier_points: Record<string, number>; updated_at: string;
};
export type GameEvent = z.infer<typeof eventStored>;
type SettingsRow = { enabled: number; default_points: number; subtask_bonus: number; work_rate_milli: number; price_milli: number; carry_cap: number; updated_at: string };

export function migrateGame(db: DatabaseSync) {
	let version = db.prepare("SELECT value FROM meta WHERE key='game_schema'").get()?.value;
	if (version === undefined) {
		db.exec(`
			CREATE TABLE game_settings (
				id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
				default_points INTEGER NOT NULL DEFAULT 10, subtask_bonus INTEGER NOT NULL DEFAULT 5,
				work_rate_milli INTEGER NOT NULL DEFAULT 200, price_milli INTEGER NOT NULL DEFAULT 1000,
				updated_at TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z'
			);
			INSERT INTO game_settings(id) VALUES(1);
			CREATE TABLE game_tier_points (
				tier_id INTEGER PRIMARY KEY, points INTEGER NOT NULL CHECK(points BETWEEN 0 AND 100000)
			);
			CREATE TABLE game_event (
				seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
				kind TEXT NOT NULL CHECK(kind IN ('task','subtask','task_reverse','task_adjust','work','buy','spend')),
				points_milli INTEGER NOT NULL, bank_sec INTEGER NOT NULL DEFAULT 0, ref TEXT NULL,
				date TEXT NOT NULL, minute INTEGER NOT NULL CHECK(minute BETWEEN 0 AND 1439), created_at TEXT NOT NULL
			);
			CREATE INDEX idx_game_event_ref ON game_event(ref);
			CREATE TABLE game_task_award (
				task_id TEXT PRIMARY KEY, event_id TEXT NOT NULL, points_milli INTEGER NOT NULL
			);
			INSERT INTO meta VALUES('game_schema',1);
		`);
		version = 1;
	}
	if (version === 1) {
		// v2: daily carry-over cap. SQLite cannot widen the event kind CHECK in place, so the ledger table is rebuilt.
		// settled_date starts at today, so an upgrade never takes points away before the next day begins.
		db.exec(`
			ALTER TABLE game_settings ADD COLUMN carry_cap INTEGER NOT NULL DEFAULT ${DEFAULT_CARRY_CAP} CHECK(carry_cap BETWEEN 0 AND 100000);
			ALTER TABLE game_settings ADD COLUMN settled_date TEXT NULL;
			CREATE TABLE game_event_v2 (
				seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
				kind TEXT NOT NULL CHECK(kind IN ('task','subtask','task_reverse','task_adjust','work','buy','spend','expire')),
				points_milli INTEGER NOT NULL, bank_sec INTEGER NOT NULL DEFAULT 0, ref TEXT NULL,
				date TEXT NOT NULL, minute INTEGER NOT NULL CHECK(minute BETWEEN 0 AND 1439), created_at TEXT NOT NULL
			);
			INSERT INTO game_event_v2(seq,id,kind,points_milli,bank_sec,ref,date,minute,created_at)
				SELECT seq,id,kind,points_milli,bank_sec,ref,date,minute,created_at FROM game_event ORDER BY seq;
			DROP TABLE game_event;
			ALTER TABLE game_event_v2 RENAME TO game_event;
			CREATE INDEX idx_game_event_ref ON game_event(ref);
			UPDATE meta SET value=2 WHERE key='game_schema';
		`);
		db.prepare('UPDATE game_settings SET settled_date=? WHERE id=1').run(today());
		version = 2;
	}
	if (version !== 2) throw new Error('Cannot open a game database from a newer version');
}

const toMilli = (n: number) => Math.round(n * 1000);

export function gameSettings(db: DatabaseSync): GameSettings {
	const r = db.prepare('SELECT enabled,default_points,subtask_bonus,work_rate_milli,price_milli,carry_cap,updated_at FROM game_settings WHERE id=1').get() as unknown as SettingsRow;
	const tier_points: Record<string, number> = {};
	for (const t of db.prepare('SELECT tier_id,points FROM game_tier_points ORDER BY tier_id').all() as { tier_id: number; points: number }[]) tier_points[String(t.tier_id)] = t.points;
	return {
		enabled: r.enabled === 1, default_points: r.default_points, subtask_bonus: r.subtask_bonus,
		work_rate: r.work_rate_milli / 1000, price_per_min: r.price_milli / 1000, carry_cap: r.carry_cap, tier_points, updated_at: r.updated_at
	};
}

const isEnabled = (db: DatabaseSync) => (db.prepare('SELECT enabled FROM game_settings WHERE id=1').get() as { enabled: number }).enabled === 1;

function writeSettings(db: DatabaseSync, s: Omit<GameSettings, 'tier_points' | 'carry_cap'> & { carry_cap?: number }) {
	db.prepare('UPDATE game_settings SET enabled=?,default_points=?,subtask_bonus=?,work_rate_milli=?,price_milli=?,carry_cap=COALESCE(?,carry_cap),updated_at=? WHERE id=1')
		.run(Number(s.enabled), s.default_points, s.subtask_bonus, toMilli(s.work_rate), toMilli(s.price_per_min), s.carry_cap ?? null, new Date(s.updated_at).toISOString());
}

function writeTierPoints(db: DatabaseSync, rows: { tier_id: number; points: number }[]) {
	db.exec('DELETE FROM game_tier_points');
	const known = new Set((db.prepare('SELECT id FROM task_tier').all() as { id: number }[]).map((t) => t.id));
	const insert = db.prepare('INSERT OR REPLACE INTO game_tier_points(tier_id,points) VALUES(?,?)');
	for (const t of rows) if (known.has(t.tier_id)) insert.run(t.tier_id, t.points);
}

/** Drop tier values whose tier no longer exists (after a taxonomy restore), so a reused tier id starts fresh */
export function pruneTierPoints(db: DatabaseSync) {
	db.exec('DELETE FROM game_tier_points WHERE tier_id NOT IN (SELECT id FROM task_tier)');
}

/** Last writer wins on updated_at: an older body is ignored. Replaces every tier value; unknown tiers are dropped */
export function saveGameSettings(db: DatabaseSync, s: z.infer<typeof settingsInput>): GameSettings {
	const current = gameSettings(db);
	if (Date.parse(s.updated_at) < Date.parse(current.updated_at)) return current;
	writeSettings(db, s);
	writeTierPoints(db, Object.entries(s.tier_points).map(([k, v]) => ({ tier_id: Number(k), points: v })));
	return gameSettings(db);
}

/**
 * Daily rollover, applied lazily before any ledger read or write: on the first call of a new `TZ_APP` day,
 * a balance above `carry_cap` loses the excess through one `expire` event (dated the new day, minute 0).
 * Skipped days collapse into that one event; a balance at or below the cap (or negative) is left alone.
 */
export function settleDay(db: DatabaseSync, date = today()) {
	const r = db.prepare('SELECT carry_cap,settled_date FROM game_settings WHERE id=1').get() as { carry_cap: number; settled_date: string | null };
	if (r.settled_date !== null && r.settled_date >= date) return;
	db.prepare('UPDATE game_settings SET settled_date=? WHERE id=1').run(date);
	if (r.settled_date === null) return;
	const balance = (db.prepare('SELECT COALESCE(SUM(points_milli),0) AS p FROM game_event').get() as { p: number }).p;
	const excess = balance - toMilli(r.carry_cap);
	if (excess <= 0) return;
	insertEvent(db, { id: `expire_${randomUUID()}`, kind: 'expire', points_milli: -excess, bank_sec: 0, ref: null, date, minute: 0, created_at: nowISO() });
}

/** Points balance (may be negative) and bought free time (never shown below 0) */
export function totals(db: DatabaseSync) {
	const r = db.prepare('SELECT COALESCE(SUM(points_milli),0) AS p, COALESCE(SUM(bank_sec),0) AS b, COALESCE(MAX(seq),0) AS seq FROM game_event').get() as { p: number; b: number; seq: number };
	return { balance_milli: r.p, bank_sec: Math.max(0, r.b), seq: r.seq };
}

export function awards(db: DatabaseSync): Record<string, number> {
	const out: Record<string, number> = {};
	for (const a of db.prepare('SELECT task_id,points_milli FROM game_task_award ORDER BY task_id').all() as { task_id: string; points_milli: number }[]) out[a.task_id] = a.points_milli;
	return out;
}

const EVENT_COLS = 'id,kind,points_milli,bank_sec,ref,date,minute,created_at';
const eventRow = (db: DatabaseSync, eventId: string) => db.prepare(`SELECT ${EVENT_COLS} FROM game_event WHERE id=?`).get(eventId) as unknown as GameEvent;

/** Append one ledger event; idempotent on id (a repeat returns the stored row with inserted=false) */
export function insertEvent(db: DatabaseSync, e: GameEvent): { row: GameEvent; inserted: boolean } {
	const res = db.prepare(`INSERT INTO game_event(${EVENT_COLS}) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`)
		.run(e.id, e.kind, e.points_milli, e.bank_sec, e.ref, e.date, e.minute, e.created_at);
	return { row: eventRow(db, e.id), inserted: Number(res.changes) > 0 };
}

/** A client buy/spend event mapped onto the ledger. Never rejected for a low balance */
export function clientEvent(e: z.infer<typeof eventInput>): GameEvent {
	const base = { id: e.id, kind: e.kind, date: e.date, minute: e.minute, created_at: nowISO() };
	return e.kind === 'buy'
		? { ...base, points_milli: -e.cost_milli, bank_sec: e.minutes * 60, ref: null }
		: { ...base, points_milli: 0, bank_sec: -e.seconds, ref: e.ref };
}

/** Newest first, with the task title joined in for task events */
export function recentEvents(db: DatabaseSync, limit: number) {
	return db.prepare(`SELECT e.seq,e.id,e.kind,e.points_milli,e.bank_sec,e.ref,e.date,e.minute,e.created_at,t.title
		FROM game_event e LEFT JOIN task t ON e.kind IN ('task','subtask','task_reverse','task_adjust') AND t.id = e.ref
		ORDER BY e.seq DESC LIMIT ?`).all(limit) as unknown as (GameEvent & { seq: number; title: string | null })[];
}

function serverEvent(db: DatabaseSync, kind: GameEvent['kind'], points_milli: number, ref: string, id = `${kind}_${randomUUID()}`, when = journalNow()) {
	settleDay(db);
	return insertEvent(db, { id, kind, points_milli, bank_sec: 0, ref, date: when.date, minute: when.minute, created_at: nowISO() }).row;
}

/** Subtasks pay the flat bonus; top-level tasks pay their override, else their tier's value, else the default */
export function taskValueMilli(db: DatabaseSync, t: Pick<TaskRow, 'parent_id' | 'tier' | 'points'>): number {
	const s = gameSettings(db);
	if (t.parent_id !== null) return toMilli(s.subtask_bonus);
	const tier = t.tier === null ? undefined : s.tier_points[String(t.tier)];
	return toMilli(t.points ?? tier ?? s.default_points);
}

/** What the task's current award paid when it was earned (its latest completion event) */
function completionMilli(db: DatabaseSync, taskId: string): number | undefined {
	const r = db.prepare("SELECT points_milli FROM game_event WHERE ref=? AND kind IN ('task','subtask') ORDER BY seq DESC LIMIT 1").get(taskId) as { points_milli: number } | undefined;
	return r?.points_milli;
}

/**
 * Keep a task's award in step with its status, inside the task write's transaction:
 * - not done (todo/doing/cancelled/delayed) with an award: compensate and drop it, even while game mode is off;
 * - just became done, no award, game mode on: award its value;
 * - done top-level task whose override changed, game mode on: adjust by the difference (a cleared override
 *   goes back to the value earned at completion, never the current tier value).
 * Soft delete is not a status change, so a deleted completed task keeps its points.
 */
export function onTaskWrite(db: DatabaseSync, before: TaskRow | undefined, after: TaskRow, pointsChanged: boolean) {
	const award = db.prepare('SELECT event_id,points_milli FROM game_task_award WHERE task_id=?').get(after.id) as { event_id: string; points_milli: number } | undefined;
	const done = after.status === 'done';
	if (!done) {
		if (!award) return;
		serverEvent(db, 'task_reverse', -award.points_milli, after.id);
		db.prepare('DELETE FROM game_task_award WHERE task_id=?').run(after.id);
		return;
	}
	if (!isEnabled(db)) return;
	if (!award) {
		if (before?.status === 'done') return;
		const value = taskValueMilli(db, after);
		const ev = serverEvent(db, after.parent_id === null ? 'task' : 'subtask', value, after.id);
		db.prepare('INSERT INTO game_task_award(task_id,event_id,points_milli) VALUES(?,?,?)').run(after.id, ev.id, value);
		return;
	}
	if (pointsChanged && after.parent_id === null) {
		// Clearing the override restores what the task earned at completion, so a later tier change never leaks in
		const value = after.points === null ? completionMilli(db, after.id) ?? award.points_milli : taskValueMilli(db, after);
		const diff = value - award.points_milli;
		if (!diff) return;
		const ev = serverEvent(db, 'task_adjust', diff, after.id);
		db.prepare('UPDATE game_task_award SET event_id=?,points_milli=? WHERE task_id=?').run(ev.id, value, after.id);
	}
}

/** Passive work points for a newly recorded focus/stopwatch session; runs under 60 s earn nothing */
export function onSessionInserted(db: DatabaseSync, s: { id: string; duration_sec: number; date: string; start_min: number }) {
	if (s.duration_sec < 60) return;
	const r = db.prepare('SELECT enabled,work_rate_milli FROM game_settings WHERE id=1').get() as { enabled: number; work_rate_milli: number };
	if (r.enabled !== 1) return;
	const milli = Math.round(s.duration_sec * r.work_rate_milli / 60);
	if (milli <= 0) return;
	serverEvent(db, 'work', milli, s.id, `work_${s.id}`, { date: s.date, minute: s.start_min });
}

export function exportGame(db: DatabaseSync) {
	const { tier_points, ...settings } = gameSettings(db);
	return {
		settings,
		tier_points: Object.entries(tier_points).map(([k, v]) => ({ tier_id: Number(k), points: v })),
		events: db.prepare(`SELECT ${EVENT_COLS} FROM game_event ORDER BY seq`).all() as unknown as GameEvent[],
		awards: db.prepare('SELECT task_id,event_id,points_milli FROM game_task_award ORDER BY task_id').all() as { task_id: string; event_id: string; points_milli: number }[]
	};
}

/** Replaces the whole ledger and settings with the backup contents */
export function restoreGame(db: DatabaseSync, g: z.infer<typeof gameBackup>) {
	db.exec('DELETE FROM game_event; DELETE FROM game_task_award');
	writeSettings(db, g.settings);
	writeTierPoints(db, g.tier_points);
	for (const e of g.events) insertEvent(db, e);
	const award = db.prepare('INSERT OR REPLACE INTO game_task_award(task_id,event_id,points_milli) VALUES(?,?,?)');
	for (const a of g.awards) award.run(a.task_id, a.event_id, a.points_milli);
	// The restored balance counts as today's: the next rollover happens tomorrow
	db.prepare('UPDATE game_settings SET settled_date=? WHERE id=1').run(today());
}
