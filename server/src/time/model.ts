import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { isISODate } from '../lib/time.ts';
import { badRequest } from '../lib/errors.ts';

export const bucket = z.enum(['necessary', 'discretionary', 'sleep', 'stolen']);
export const weights = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)])
	.refine((w) => Math.abs(w[0] + w[1] + w[2] - 1) < 0.00001, 'Primary-color weights must sum to 1');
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
export const tagSchema = z.strictObject({
	id, name: z.string().trim().min(1).max(80), description: z.string().max(500),
	archived: z.boolean().default(false)
});
export const entryFields = z.strictObject({
	date: day, start_min: minute, duration_min: z.number().int().min(1).max(1440),
	category_id: z.string().min(1).max(64).regex(/^[\w-]+$/), // Existence is checked against the database categories at write time
	title: z.string().trim().min(1).max(500),
	task_id: id.nullable().default(null),
	source_ref: z.string().trim().min(1).max(240).nullable().default(null),
	bucket: bucket.nullable().default(null),
	custom_weights: weights.nullable().default(null),
	happiness: z.number().int().min(1).max(10).nullable().default(null),
	meaning: z.enum(['high','neutral','negative']).nullable().default(null),
	elements: z.array(z.enum(['flow','connection','meaning','dopamine'])).max(4).default([]),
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
	if (version !== 6) throw new Error('Cannot open a time-log database from a newer version');
}
