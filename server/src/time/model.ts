import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { isISODate } from '../lib/time.ts';
import { badRequest } from '../lib/errors.ts';

/** Time buckets are user-editable (schema v7); each entry picks one or none. These five are seeded once; ids of later ones are random */
export const DEFAULT_BUCKETS = [
	{ id: 'stolen', name: 'Stolen / Distracted time', color: '#E86A58' },
	{ id: 'necessary', name: 'Sleep / Necessary', color: '#8D99AE' },
	{ id: 'break', name: 'Break', color: '#82AC89' },
	{ id: 'productivity', name: 'Productivity', color: '#4A90E2' },
	{ id: 'craft', name: 'Craft / Development', color: '#F5B74F' }
];
/** Bucket chart colors (schema v9): the defaults above first, then picked in order for new buckets */
export const BUCKET_COLORS = ['#E86A58','#8D99AE','#82AC89','#4A90E2','#F5B74F','#A38AC4','#5BB5B0','#E57FA8','#C9A27E','#EB9654'];
/** Built-in categories removed in v8; their entries moved to Untiered */
export const REMOVED_CATEGORIES = ['stolen', 'growth', 'connection', 'body', 'together', 'social', 'creative'];
/** Pre-v7 bucket ids: sleep and necessary merged, discretionary became Break */
const LEGACY_BUCKET: Record<string, string> = { sleep: 'necessary', discretionary: 'break' };
/** Pre-v7 built-in category defaults, for entries that followed their category (others defaulted to discretionary) */
const LEGACY_CATEGORY_BUCKET: Record<string, string | null> = { maintenance: 'necessary', stolen: 'stolen', skipped: null };
export function legacyEntryBucket(entryBucket: unknown, categoryId: unknown, categoryBucket: unknown): string | null {
	const raw = typeof entryBucket === 'string' ? entryBucket
		: typeof categoryBucket === 'string' && categoryId !== 'skipped' ? categoryBucket
		: LEGACY_CATEGORY_BUCKET[String(categoryId)] !== undefined ? LEGACY_CATEGORY_BUCKET[String(categoryId)] : 'discretionary';
	return raw === null ? null : LEGACY_BUCKET[raw] ?? raw;
}
export const day = z.string().refine(isISODate, 'Date must be YYYY-MM-DD');
const minute = z.number().int().min(0).max(1439);
export const sleepWindow = z.strictObject({ start: minute, end: minute })
	.refine((w) => w.start !== w.end, 'Bedtime and wake time cannot be the same');
/** Sleep per weekday, Monday first; null = no sleep set for that day */
export const sleepWeek = z.array(sleepWindow.nullable()).length(7);
export const NO_SLEEP: (null)[] = [null, null, null, null, null, null, null];
export const prefsSchema = z.strictObject({
	unit_min: z.union([z.literal(5), z.literal(10), z.literal(15)]),
	sleep: sleepWeek
});
export type Prefs = z.infer<typeof prefsSchema>;
/** Index into `sleep` (Monday = 0) for a business date */
export const weekday = (date: string) => (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7;
export const id = z.string().min(1).max(64).regex(/^[\w-]+$/);
export const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color must be #RRGGBB');
// Backups from before schema v9 have no bucket colors: restore fills them in from BUCKET_COLORS
export const bucketSchema = z.strictObject({ id, name: z.string().trim().min(1, 'Bucket name cannot be empty').max(40), color: hexColor.optional() });
export type BucketInput = z.infer<typeof bucketSchema>;
export type Bucket = BucketInput & { color: string };
export const tagSchema = z.strictObject({
	id, name: z.string().trim().min(1).max(80), description: z.string().max(500),
	archived: z.boolean().default(false)
});
export const entryFields = z.strictObject({
	date: day, start_min: minute, duration_min: z.number().int().min(1).max(1440),
	// Existence is checked against the database categories at write time; categories removed in v8 map to Untiered
	category_id: z.preprocess((v) => typeof v === 'string' && REMOVED_CATEGORIES.includes(v) ? 'untiered' : v, z.string().min(1).max(64).regex(/^[\w-]+$/)),
	title: z.string().trim().min(1).max(500),
	task_id: id.nullable().default(null),
	source_ref: z.string().trim().min(1).max(240).nullable().default(null),
	happiness: z.number().int().min(1).max(10).nullable().default(null),
	// A 1-10 score since v7; the old high/neutral/negative ratings are dropped
	meaning: z.preprocess((v) => typeof v === 'string' ? null : v, z.number().int().min(1).max(10).nullable()).default(null),
	// Existence is checked against the database buckets at write time; pre-v7 ids from offline clients and backups are mapped
	bucket: z.preprocess((v) => typeof v === 'string' ? LEGACY_BUCKET[v] ?? v : v, id.nullable()).default(null),
	// Removed (elements in v7; primary-color override in v8): accepted from older clients and backups, then discarded
	elements: z.unknown().optional().transform(() => undefined),
	custom_weights: z.unknown().optional().transform(() => undefined),
	tags: z.array(id).max(50).refine((a) => new Set(a).size === a.length, 'Tags must be unique').default([]),
	note: z.string().max(5000).default(''),
	reviewed_at: z.iso.datetime().nullable().default(null)
});
export const storedSchema = entryFields.extend({ id, created_at: z.iso.datetime(), updated_at: z.iso.datetime() });
export type Entry = z.infer<typeof storedSchema>;
export type Input = z.infer<typeof entryFields>;
export type Tag = z.infer<typeof tagSchema>;
export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
	const result = schema.safeParse(value);
	if (!result.success) throw badRequest(result.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' · ')).join('；'));
	return result.data;
}

/** Tags from schema v3 and older backups: person/place kinds, possibly duplicated across kinds */
export type LegacyTag = Omit<Tag, 'archived'> & { archived?: boolean; kind?: string };
type LegacyRefs = { tags?: string[]; people?: string[]; location?: string | null };

/**
 * Collapse person/place tags into one kind-less list. Tags whose trimmed names match case-insensitively
 * merge into the first one (input order): it stays active if any duplicate was active and keeps the longest
 * description. Entries get `tags = unique(people ∪ location)` mapped through the merged IDs. Pure; used by the
 * v4 migration and by backup import.
 */
export function mergeLegacyTags<E extends LegacyRefs>(tags: LegacyTag[], entries: E[]) {
	const byName = new Map<string, Tag>();
	const remap = new Map<string, string>();
	for (const t of tags) {
		const name = t.name.trim();
		const key = name.toLowerCase();
		const first = byName.get(key);
		const archived = Boolean(t.archived);
		if (!first) {
			byName.set(key, { id: t.id, name, description: t.description, archived });
			remap.set(t.id, t.id);
			continue;
		}
		remap.set(t.id, first.id);
		first.archived &&= archived;
		if (t.description.length > first.description.length) first.description = t.description;
	}
	const merged = entries.map(({ people, location, ...rest }) => {
		const ids = [...(rest.tags ?? []), ...(people ?? []), ...(location ? [location] : [])].map((t) => remap.get(t) ?? t);
		return { ...rest, tags: [...new Set(ids)] };
	});
	return { tags: [...byName.values()], entries: merged };
}

export function migrateTime(db: DatabaseSync) {
	let version = db.prepare("SELECT value FROM meta WHERE key='time_schema'").get()?.value;
	if (version === undefined) {
		db.exec(`
			CREATE TABLE time_entry (
				id TEXT PRIMARY KEY, date TEXT NOT NULL, start_min INTEGER NOT NULL, duration_min INTEGER NOT NULL,
				source_ref TEXT, data TEXT NOT NULL CHECK(json_valid(data)),
				CHECK(start_min >= 0 AND duration_min > 0 AND start_min + duration_min <= 1440),
				UNIQUE(date,source_ref)
			);
			CREATE INDEX idx_time_day ON time_entry(date,start_min);
			CREATE TABLE time_tag (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL, UNIQUE(kind,name));
			CREATE TABLE time_settings (id INTEGER PRIMARY KEY CHECK(id=1), unit_min INTEGER NOT NULL, sleep_start INTEGER NOT NULL, sleep_end INTEGER NOT NULL);
			INSERT INTO time_settings VALUES(1,10,1350,480);
			INSERT INTO meta VALUES('time_schema',1);
		`);
		version = 1;
	}
	if (version === 1) {
		// v2: categories are editable. Built-in categories store only changed fields, custom ones store the full definition
		db.exec(`
			CREATE TABLE time_category (id TEXT PRIMARY KEY, data TEXT NOT NULL CHECK(json_valid(data)));
			UPDATE meta SET value=2 WHERE key='time_schema';
		`);
		version = 2;
	}
	if (version === 2) {
		db.exec(`
			ALTER TABLE time_entry ADD COLUMN task_id TEXT;
			UPDATE time_entry SET task_id = json_extract(data, '$.task_id'), data = json_remove(data, '$.task_id')
			WHERE json_type(data, '$.task_id') IS NOT NULL;
			ALTER TABLE time_tag ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1));
			UPDATE meta SET value=3 WHERE key='time_schema';
		`);
		version = 3;
	}
	if (version === 3) {
		// v4: person/place tags merge into one tag kind. The table is rebuilt without the `kind` column, with
		// names unique case-insensitively; entries replace `people`/`location` with `tags`.
		// Runs inside openDb's migration transaction.
		const legacy = db.prepare('SELECT id,name,description,archived FROM time_tag ORDER BY rowid').all()
			.map((r) => ({ id: String(r.id), name: String(r.name), description: String(r.description), archived: Boolean(r.archived) }));
		const rows = db.prepare('SELECT id,data FROM time_entry').all();
		const { tags, entries } = mergeLegacyTags(legacy, rows.map((r) => JSON.parse(String(r.data)) as LegacyRefs));
		db.exec(`
			DROP TABLE time_tag;
			CREATE TABLE time_tag (
				id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, description TEXT NOT NULL,
				archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
			);
		`);
		const insert = db.prepare('INSERT INTO time_tag(id,name,description,archived) VALUES(?,?,?,?)');
		for (const t of tags) insert.run(t.id, t.name, t.description, Number(t.archived));
		const update = db.prepare('UPDATE time_entry SET data=? WHERE id=?');
		entries.forEach((data, i) => update.run(JSON.stringify(data), rows[i].id!));
		db.exec("UPDATE meta SET value=4 WHERE key='time_schema'");
		version = 4;
	}
	if (version === 4) {
		// v5: one optional sleep window per weekday replaces the single sleep_start/sleep_end pair.
		// The old window is dropped on purpose: every day starts with no sleep set.
		db.exec(`
			CREATE TABLE time_settings_v5 (id INTEGER PRIMARY KEY CHECK(id=1), unit_min INTEGER NOT NULL, sleep TEXT NOT NULL CHECK(json_valid(sleep)));
			INSERT INTO time_settings_v5 SELECT id, unit_min, '${JSON.stringify(NO_SLEEP)}' FROM time_settings;
			DROP TABLE time_settings;
			ALTER TABLE time_settings_v5 RENAME TO time_settings;
			UPDATE meta SET value=5 WHERE key='time_schema';
		`);
		version = 5;
	}
	if (version === 5) {
		// v6: categories follow task tiers (one per tier, computed, not stored). The original six built-ins are archived:
		// hidden from quick capture, still shown and counted in history, and they can be restored in Settings.
		const archive = db.prepare(`INSERT INTO time_category(id,data) VALUES(?,'{"archived":true}')
			ON CONFLICT(id) DO UPDATE SET data=json_set(data,'$.archived',json('true'))`);
		for (const id of ['growth', 'connection', 'body', 'together', 'social', 'creative']) archive.run(id);
		db.exec("UPDATE meta SET value=6 WHERE key='time_schema'");
		version = 6;
	}
	if (version === 6) {
		// v7: time buckets become user-editable rows and categories lose their default bucket. Entries that followed their
		// category's default get that bucket written on them, then old ids map to the new set (sleep and necessary merge,
		// discretionary becomes Break). Meaning turns into a 1-10 score, so the old ratings are cleared; experience elements go.
		db.exec('CREATE TABLE IF NOT EXISTS time_bucket (id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, pos INTEGER NOT NULL)');
		const insert = db.prepare('INSERT OR IGNORE INTO time_bucket(id,name,pos) VALUES(?,?,?)');
		DEFAULT_BUCKETS.forEach((b, i) => insert.run(b.id, b.name, i));
		const categoryBucket = new Map(db.prepare("SELECT id, json_extract(data,'$.bucket') AS bucket FROM time_category").all()
			.map((r) => [String(r.id), r.bucket]));
		const update = db.prepare('UPDATE time_entry SET data=? WHERE id=?');
		for (const row of db.prepare('SELECT id,data FROM time_entry').all()) {
			const { elements: _e, ...data } = JSON.parse(String(row.data));
			data.bucket = legacyEntryBucket(data.bucket, data.category_id, categoryBucket.get(data.category_id));
			data.meaning = null;
			update.run(JSON.stringify(data), row.id!);
		}
		db.exec(`
			UPDATE time_category SET data=json_remove(data,'$.bucket');
			UPDATE meta SET value=7 WHERE key='time_schema';
		`);
		version = 7;
	}
	if (version === 7) {
		// v8: the Growth / Connection / Body primary colors go (time buckets on entries replace them). Stolen Time and the
		// six original built-ins go away; their entries move to Untiered, keeping their buckets, and their stored settings are dropped.
		const removed = REMOVED_CATEGORIES.map(() => '?').join(',');
		db.prepare(`UPDATE time_entry SET data=json_set(data,'$.category_id','untiered') WHERE json_extract(data,'$.category_id') IN (${removed})`).run(...REMOVED_CATEGORIES);
		db.prepare(`DELETE FROM time_category WHERE id IN (${removed})`).run(...REMOVED_CATEGORIES);
		db.exec(`
			UPDATE time_entry SET data=json_remove(data,'$.custom_weights');
			UPDATE time_category SET data=json_remove(data,'$.weights','$.bucket');
			UPDATE meta SET value=8 WHERE key='time_schema';
		`);
		version = 8;
	}
	if (version === 8) {
		// v9: each time bucket stores its chart color. Existing buckets keep the color they were drawn in (by list position).
		const columns = db.prepare('PRAGMA table_info(time_bucket)').all().map((c) => c.name);
		if (!columns.includes('color')) db.exec("ALTER TABLE time_bucket ADD COLUMN color TEXT NOT NULL DEFAULT '#8D99AE'");
		const recolor = db.prepare('UPDATE time_bucket SET color=? WHERE id=?');
		db.prepare('SELECT id FROM time_bucket ORDER BY pos, rowid').all().forEach((r, i) => recolor.run(BUCKET_COLORS[i % BUCKET_COLORS.length], r.id!));
		db.exec("UPDATE meta SET value=9 WHERE key='time_schema'");
		version = 9;
	}
	if (version !== 9) throw new Error('Cannot open a time-log database from a newer version');
}
