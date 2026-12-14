import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { entries, saveSettings, settings, tags, writeEntry } from './entries.ts';
import { bucketSchema, DEFAULT_BUCKETS, id, legacyEntryBucket, mergeLegacyTags, NO_SLEEP, prefsSchema, storedSchema, tagSchema } from './model.ts';
import { categoryBackup, exportCategories, restoreCategories } from './categories.ts';
import { listBuckets, restoreBuckets } from './buckets.ts';

// Backups written before the tag merge: tags carry a person/place `kind`, entries carry `people` and `location`
const legacyShape = z.object({
	tags: z.array(tagSchema.extend({ kind: z.enum(['person','place']).optional() })),
	entries: z.array(z.looseObject({ people: z.array(id).optional(), location: id.nullable().optional(), tags: z.array(id).optional() }))
});
const isLegacy = (rows: unknown[], keys: string[]) => rows.some((r) => !!r && typeof r === 'object' && keys.some((k) => Object.hasOwn(r, k)));
function upgradeLegacy(value: unknown) {
	if (!value || typeof value !== 'object') return value;
	const { tags, entries } = value as { tags?: unknown; entries?: unknown };
	if (!Array.isArray(tags) || !Array.isArray(entries) || !(isLegacy(tags, ['kind']) || isLegacy(entries, ['people','location']))) return value;
	const legacy = legacyShape.safeParse({ tags, entries });
	// Leave malformed input untouched so the strict schema reports the real problem
	if (!legacy.success) return value;
	return { ...value, ...mergeLegacyTags(legacy.data.tags, legacy.data.entries) };
}

// Backups from before schema v7 have no bucket list: restore the default buckets, and give each entry the bucket it
// had (or its category's old default), mapped to the new ids
function upgradeBuckets(value: unknown) {
	if (!value || typeof value !== 'object' || Array.isArray(value) || Object.hasOwn(value, 'buckets')) return value;
	const { categories, entries } = value as { categories?: unknown; entries?: unknown };
	const categoryBucket = new Map(Array.isArray(categories)
		? categories.filter((c) => c && typeof c === 'object').map((c) => [c.id, c.bucket]) : []);
	const upgraded = Array.isArray(entries) ? entries.map((e) => !e || typeof e !== 'object' ? e
		: { ...e, bucket: legacyEntryBucket(e.bucket, e.category_id, categoryBucket.get(e.category_id)) }) : entries;
	return { ...value, buckets: DEFAULT_BUCKETS, entries: upgraded };
}

// Backups from before per-weekday sleep carry one sleep_start/sleep_end pair: import them with no sleep set
const legacySettings = z.strictObject({ unit_min: z.unknown(), sleep_start: z.number(), sleep_end: z.number() })
	.transform(({ unit_min }) => ({ unit_min, sleep: [...NO_SLEEP] }));
export const timeBackup = z.preprocess((v) => upgradeBuckets(upgradeLegacy(v)), z.strictObject({
	settings: z.preprocess((v) => legacySettings.safeParse(v).data ?? v, prefsSchema), tags: z.array(tagSchema), entries: z.array(storedSchema),
	// Older backups lack this section: keep the current categories on restore
	categories: z.array(categoryBackup).max(100).optional(),
	buckets: z.array(bucketSchema).max(20)
}));
export function exportTime(db: DatabaseSync) {
	return { settings: settings(db), categories: exportCategories(db), buckets: listBuckets(db), tags: tags(db), entries: entries(db,'0000-01-01','9999-12-31') };
}
export function restoreTime(db: DatabaseSync, time: z.infer<typeof timeBackup>) {
	db.exec('DELETE FROM time_entry; DELETE FROM time_tag');
	restoreBuckets(db, time.buckets);
	if (time.categories) restoreCategories(db, time.categories);
	const insert = db.prepare('INSERT INTO time_tag(id,name,description,archived) VALUES(?,?,?,?)');
	for (const t of time.tags) insert.run(t.id,t.name,t.description,Number(t.archived));
	// An entry bucket the backup's bucket list lacks becomes none
	const buckets = new Set(time.buckets.map((b) => b.id));
	for (const e of time.entries) writeEntry(db, e.bucket === null || buckets.has(e.bucket) ? e : { ...e, bucket: null });
	saveSettings(db, time.settings);
}
