// Focus timer (pomodoro + stopwatch): schema, validation and data access.
// Runs use task tiers (task_tier). The old timer-only tiers (focus_tier) are read-only legacy: sessions recorded
// under them keep showing under their names in the stats.
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { isISODate, nowISO } from '../lib/time.ts';
import { badRequest } from '../lib/errors.ts';
import { hasTier, listTiers } from '../taxonomy.ts';

const id = z.string().min(1).max(64).regex(/^[\w-]+$/);
export const day = z.string().refine(isISODate, 'Date must be YYYY-MM-DD');
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color must be #rrggbb');
const name = z.string().trim().min(1).max(24);
const minutes = z.number().int().min(1).max(180);
const tierId = z.number().int().min(1);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const settingsSchema = z.strictObject({
	work_min: minutes, short_min: minutes, long_min: minutes,
	long_every: z.number().int().min(2).max(12), auto_start: z.boolean(),
	/** Task tier that breaks are logged under (null = Untiered); omitted = keep the current choice */
	break_tier: tierId.nullable().optional()
});
/**
 * A recorded run. `tier_id` is a task tier; `task_id` a top-level task (its current tier wins on the server);
 * `tags` are journal tags (crafts). Breaks are recorded for the journal only: no stats, no work points.
 */
export const sessionSchema = z.strictObject({
	id, kind: z.enum(['focus', 'stopwatch', 'break']), tier_id: tierId.nullable().default(null),
	task_id: id.nullable().default(null),
	tags: z.array(id).max(50).refine((a) => new Set(a).size === a.length, 'Tags must be unique').default([]),
	date: day, start_min: z.number().int().min(0).max(1439), duration_sec: z.number().int().min(1).max(86400)
});
export const tierStored = z.strictObject({
	id, name, color, sort: z.number().int(), deleted_at: z.string().max(40).nullable(), updated_at: z.string().max(40)
});
export const sessionStored = sessionSchema.extend({ legacy_tier_id: id.nullable(), created_at: z.string().max(40) });
/** Backups from before focus schema v2: `tier_id` was a timer-tier id string, and there was no task or tags */
function upgradeSession(v: unknown) {
	if (!isObject(v) || 'legacy_tier_id' in v) return v;
	const legacy = typeof v.tier_id === 'string' ? v.tier_id : null;
	return { ...v, tier_id: legacy === null ? (v.tier_id ?? null) : null, legacy_tier_id: legacy, task_id: v.task_id ?? null, tags: v.tags ?? [] };
}
export const focusBackup = z.strictObject({
	tiers: z.array(tierStored).max(1000), sessions: z.array(z.preprocess(upgradeSession, sessionStored)).max(200000), settings: settingsSchema
});

export type TierRow = { id: string; name: string; color: string; sort: number; deleted_at: string | null; updated_at: string };
export type Settings = Omit<z.infer<typeof settingsSchema>, 'break_tier'> & { break_tier: number | null };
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
	if (version === 1) {
		// v2: runs use task tiers. Old timer-tier ids move to legacy_tier_id; sessions gain a task, journal tags (crafts)
		// and a 'break' kind (logged to the journal only). The break tier defaults to a task tier named BREAK.
		db.exec(`
			CREATE TABLE focus_session_v2 (
				id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('focus','stopwatch','break')),
				tier_id INTEGER NULL, legacy_tier_id TEXT NULL, task_id TEXT NULL,
				tags TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(tags)),
				date TEXT NOT NULL, start_min INTEGER NOT NULL CHECK(start_min BETWEEN 0 AND 1439),
				duration_sec INTEGER NOT NULL CHECK(duration_sec > 0), created_at TEXT NOT NULL
			);
			INSERT INTO focus_session_v2(id,kind,tier_id,legacy_tier_id,task_id,tags,date,start_min,duration_sec,created_at)
				SELECT id,kind,NULL,tier_id,NULL,'[]',date,start_min,duration_sec,created_at FROM focus_session;
			DROP TABLE focus_session;
			ALTER TABLE focus_session_v2 RENAME TO focus_session;
			CREATE INDEX idx_focus_session_date ON focus_session(date);
			CREATE INDEX idx_focus_session_tier ON focus_session(tier_id);
			ALTER TABLE focus_settings ADD COLUMN break_tier INTEGER NULL;
			UPDATE focus_settings SET break_tier = (SELECT id FROM task_tier WHERE upper(trim(name)) = 'BREAK' ORDER BY pos, id LIMIT 1);
			UPDATE meta SET value=2 WHERE key='focus_schema';
		`);
		version = 2;
	}
	if (version !== 2) throw new Error('Cannot open a focus database from a newer version');
}

export function settings(db: DatabaseSync): Settings {
	const r = db.prepare('SELECT work_min,short_min,long_min,long_every,auto_start,break_tier FROM focus_settings WHERE id=1').get() as Record<string, number | null>;
	// A break tier that no longer exists reads as none
	const breakTier = r.break_tier !== null && hasTier(db, r.break_tier) ? r.break_tier : null;
	return { work_min: r.work_min!, short_min: r.short_min!, long_min: r.long_min!, long_every: r.long_every!, auto_start: r.auto_start === 1, break_tier: breakTier };
}
export function saveSettings(db: DatabaseSync, s: z.infer<typeof settingsSchema>) {
	if (s.break_tier != null && !hasTier(db, s.break_tier)) throw badRequest('Unknown break tier');
	db.prepare('UPDATE focus_settings SET work_min=?,short_min=?,long_min=?,long_every=?,auto_start=?,break_tier=CASE WHEN ? THEN ? ELSE break_tier END WHERE id=1')
		.run(s.work_min, s.short_min, s.long_min, s.long_every, Number(s.auto_start), Number(s.break_tier !== undefined), s.break_tier ?? null);
}
export function tierRows(db: DatabaseSync): TierRow[] {
	return db.prepare('SELECT id,name,color,sort,deleted_at,updated_at FROM focus_tier ORDER BY sort, id').all() as unknown as TierRow[];
}

const COLS = 'id,kind,tier_id,legacy_tier_id,task_id,tags,date,start_min,duration_sec,created_at';
const unpack = (r: Record<string, unknown>) => ({ ...r, tags: JSON.parse(String(r.tags)) }) as Session;
export function sessions(db: DatabaseSync): Session[] {
	return db.prepare(`SELECT ${COLS} FROM focus_session ORDER BY date, start_min, id`).all().map(unpack);
}
export function getSession(db: DatabaseSync, sessionId: string): Session | undefined {
	const r = db.prepare(`SELECT ${COLS} FROM focus_session WHERE id=?`).get(sessionId);
	return r ? unpack(r) : undefined;
}
export function insertSession(db: DatabaseSync, s: Session) {
	db.prepare(`INSERT INTO focus_session(${COLS}) VALUES(?,?,?,?,?,?,?,?,?,?)`)
		.run(s.id, s.kind, s.tier_id, s.legacy_tier_id, s.task_id, JSON.stringify(s.tags), s.date, s.start_min, s.duration_sec, s.created_at);
}

/**
 * A task tier is being deleted: its sessions keep their time under a read-only legacy timer tier with the same
 * name and color (tier ids are reused, so a later tier must not inherit them); a break tier pointing at it is cleared.
 */
export function detachTierSessions(db: DatabaseSync, tier: { id: number; name: string; color: string }) {
	if (db.prepare('SELECT 1 FROM focus_session WHERE tier_id=? LIMIT 1').get(tier.id)) {
		const legacy = `tier${tier.id}-${randomUUID().slice(0, 8)}`;
		const sort = (db.prepare('SELECT COALESCE(MAX(sort),0)+1 AS n FROM focus_tier').get() as { n: number }).n;
		db.prepare('INSERT INTO focus_tier(id,name,color,sort,deleted_at,updated_at) VALUES(?,?,?,?,NULL,?)').run(legacy, tier.name, tier.color, sort, nowISO());
		db.prepare('UPDATE focus_session SET tier_id=NULL, legacy_tier_id=? WHERE tier_id=?').run(legacy, tier.id);
	}
	db.prepare('UPDATE focus_settings SET break_tier=NULL WHERE break_tier=?').run(tier.id);
}

export function exportFocus(db: DatabaseSync) {
	return { tiers: tierRows(db), sessions: sessions(db), settings: settings(db) };
}
/** Replaces all focus data with the backup contents (run after the taxonomy restore, so break_tier can be checked) */
export function restoreFocus(db: DatabaseSync, f: z.infer<typeof focusBackup>) {
	db.exec('DELETE FROM focus_session; DELETE FROM focus_tier');
	const tier = db.prepare('INSERT INTO focus_tier(id,name,color,sort,deleted_at,updated_at) VALUES(?,?,?,?,?,?)');
	for (const t of f.tiers) tier.run(t.id, t.name, t.color, t.sort, t.deleted_at, t.updated_at);
	for (const s of f.sessions) insertSession(db, s);
	const breakTier = f.settings.break_tier;
	saveSettings(db, { ...f.settings, break_tier: breakTier != null && !hasTier(db, breakTier) ? null : breakTier });
}

/** Monday..Sunday dates of the week containing `date` (calendar arithmetic only, no instants) */
export function weekOf(date: string): string[] {
	const d = new Date(date + 'T00:00:00Z');
	const offset = (d.getUTCDay() + 6) % 7;
	return Array.from({ length: 7 }, (_, i) => new Date(d.getTime() + (i - offset) * 86400000).toISOString().slice(0, 10));
}

type Totals = { today_sec: number; week_sec: number; total_sec: number; week_days: number[] };
const empty = (): Totals => ({ today_sec: 0, week_sec: 0, total_sec: 0, week_days: [0, 0, 0, 0, 0, 0, 0] });
function tally<K>(rows: { key: K; date: string; sec: number }[], date: string) {
	const week = weekOf(date);
	const by = new Map<K, Totals>();
	for (const r of rows) {
		const t = by.get(r.key) ?? empty();
		by.set(r.key, t);
		t.total_sec += r.sec;
		if (r.date === date) t.today_sec += r.sec;
		const i = week.indexOf(r.date);
		if (i >= 0) { t.week_sec += r.sec; t.week_days[i] += r.sec; }
	}
	return by;
}
function merge(into: Totals, v: Totals) {
	into.today_sec += v.today_sec; into.week_sec += v.week_sec; into.total_sec += v.total_sec;
	v.week_days.forEach((s, i) => { into.week_days[i] += s; });
}

/**
 * Work time (breaks excluded) per task tier, per legacy timer tier that has time, and untiered; plus crafts:
 * total journal time per tag, from every journal entry carrying it (timer runs and hand-logged ones alike).
 * Offline days (switched off in the candy jar) count for nothing.
 */
export function stats(db: DatabaseSync, date: string) {
	const week = weekOf(date);
	const rows = db.prepare(`SELECT tier_id, legacy_tier_id, date, SUM(duration_sec) AS sec FROM focus_session
		WHERE kind <> 'break' AND date NOT IN (SELECT date FROM offline_day) GROUP BY tier_id, legacy_tier_id, date`).all() as { tier_id: number | null; legacy_tier_id: string | null; date: string; sec: number }[];
	const taskTiers = listTiers(db);
	const known = new Set(taskTiers.map((t) => t.id));
	const legacyRows = tierRows(db);
	const legacyIds = new Set(legacyRows.map((t) => t.id));
	const byTier = tally(rows.filter((r) => r.tier_id !== null && known.has(r.tier_id)).map((r) => ({ key: r.tier_id!, date: r.date, sec: r.sec })), date);
	const byLegacy = tally(rows.filter((r) => r.legacy_tier_id !== null).map((r) => ({ key: r.legacy_tier_id!, date: r.date, sec: r.sec })), date);
	// No tier, a task tier that no longer exists (e.g. after a restore), or a missing legacy row: untiered
	const untiered = tally(rows.filter((r) => r.legacy_tier_id === null && (r.tier_id === null || !known.has(r.tier_id)))
		.map((r) => ({ key: null, date: r.date, sec: r.sec })), date).get(null) ?? empty();
	for (const [k, v] of byLegacy) if (!legacyIds.has(k)) merge(untiered, v);
	const tiers = taskTiers.map((t) => ({ id: t.id, name: t.name, color: t.color, ...(byTier.get(t.id) ?? empty()) }));
	// Deleted legacy tiers stay hidden along with their time
	const legacy = legacyRows.filter((t) => !t.deleted_at && byLegacy.has(t.id)).map((t) => ({ id: t.id, name: t.name, color: t.color, ...byLegacy.get(t.id)! }));
	const tagRows = db.prepare(`SELECT tag.value AS tag_id, date, SUM(duration_min) * 60 AS sec
		FROM time_entry, json_each(time_entry.data, '$.tags') AS tag WHERE time_entry.date NOT IN (SELECT date FROM offline_day) GROUP BY tag.value, date`).all() as { tag_id: string; date: string; sec: number }[];
	const byTag = tally(tagRows.map((r) => ({ key: r.tag_id, date: r.date, sec: r.sec })), date);
	const crafts = (db.prepare('SELECT id,name FROM time_tag ORDER BY name').all() as { id: string; name: string }[])
		.filter((t) => byTag.has(t.id)).map((t) => ({ id: t.id, name: t.name, ...byTag.get(t.id)! }));
	return { date, week_start: week[0], tiers, legacy, untiered, crafts };
}
