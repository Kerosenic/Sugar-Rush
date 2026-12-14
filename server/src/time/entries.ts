import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { conflict, badRequest, notFound } from '../lib/errors.ts';
import { nowISO } from '../lib/time.ts';
import { day, entryFields, parse, prefsSchema, weekday, type Entry, type Input, type Prefs, type Tag } from './model.ts';
import { findCategory } from './categories.ts';
import { hasBucket } from './buckets.ts';

function unpack(row: Record<string, SQLOutputValue>): Entry {
	const { data, ...base } = row;
	return { ...JSON.parse(String(data)), ...base };
}

export function entries(db: DatabaseSync, from: string, to: string) {
	return db.prepare('SELECT * FROM time_entry WHERE date BETWEEN ? AND ? ORDER BY date,start_min').all(from,to).map(unpack);
}
/** Entries carrying a tag across all dates, newest first. Pages hold whole days, so one may exceed `limit`. */
export function entriesByTag(db: DatabaseSync, tag: string, before: string | null, limit: number) {
	const match = "EXISTS (SELECT 1 FROM json_each(time_entry.data, '$.tags') WHERE value = ?)";
	const rows = db.prepare(`SELECT * FROM time_entry WHERE ${match} AND (? IS NULL OR date < ?)
		ORDER BY date DESC, start_min DESC LIMIT ?`).all(tag, before, before, limit + 1).map(unpack);
	if (rows.length <= limit) return { entries: rows, next_before: null };
	const last = rows[limit - 1].date;
	const sameDay = db.prepare(`SELECT * FROM time_entry WHERE ${match} AND date = ? ORDER BY start_min DESC`).all(tag, last).map(unpack);
	const page = [...rows.slice(0, limit).filter((e) => e.date !== last), ...sameDay];
	const more = db.prepare(`SELECT 1 FROM time_entry WHERE ${match} AND date < ? LIMIT 1`).get(tag, last);
	return { entries: page, next_before: more ? last : null };
}
export function one(db: DatabaseSync, id: string, expected?: string) {
	const row = db.prepare('SELECT * FROM time_entry WHERE id=?').get(id);
	if (!row) throw notFound('Time block');
	const e = unpack(row);
	if (expected && expected !== e.updated_at) throw conflict('STALE', 'This entry has changed; close and refresh before editing');
	return e;
}
export function tags(db: DatabaseSync) {
	return db.prepare('SELECT * FROM time_tag ORDER BY name').all().map(asTag);
}
export function asTag(row: Record<string, SQLOutputValue>): Tag {
	return { ...row, archived: Boolean(row.archived) } as Tag;
}
export function tagUsage(db: DatabaseSync): Record<string, number> {
	const rows = db.prepare(`
		SELECT tag.value AS tag_id, COUNT(*) AS total FROM time_entry, json_each(time_entry.data, '$.tags') AS tag
		GROUP BY tag.value
	`).all();
	return Object.fromEntries(rows.map(({ tag_id, total }) => [String(tag_id), Number(total)]));
}
export function settings(db: DatabaseSync): Prefs {
	const row = db.prepare('SELECT unit_min,sleep FROM time_settings WHERE id=1').get()!;
	return parse(prefsSchema, { unit_min: row.unit_min, sleep: JSON.parse(String(row.sleep)) });
}
export function saveSettings(db: DatabaseSync, p: Prefs) {
	db.prepare('UPDATE time_settings SET unit_min=?,sleep=? WHERE id=1').run(p.unit_min, JSON.stringify(p.sleep));
}
export function writeEntry(db: DatabaseSync, entry: Entry, update = false) {
	const { id, date, start_min, duration_min, source_ref, task_id, ...data } = entry;
	if (start_min + duration_min > 1440) throw badRequest('Time block is outside the day');
	const overlap = db.prepare('SELECT 1 FROM time_entry WHERE date=? AND id<>? AND start_min < ? AND start_min+duration_min > ? LIMIT 1')
		.get(date, id, start_min + duration_min, start_min);
	if (overlap) throw conflict('TIME_OVERLAP', 'This period already has an entry; refresh the timeline and pick an empty slot');
	const hasTag = db.prepare('SELECT 1 FROM time_tag WHERE id=?');
	if (data.tags.some((t) => !hasTag.get(t))) throw badRequest('Tag does not exist');
	const cat = findCategory(db, data.category_id);
	if (!cat) throw badRequest('Unknown category');
	if (data.bucket !== null && !hasBucket(db, data.bucket)) throw badRequest('Unknown time bucket');
	const args = [date, start_min, duration_min, source_ref, task_id, JSON.stringify(data), id] as const;
	if (update) db.prepare('UPDATE time_entry SET date=?, start_min=?, duration_min=?, source_ref=?, task_id=?, data=? WHERE id=?').run(...args);
	else db.prepare('INSERT INTO time_entry(date,start_min,duration_min,source_ref,task_id,data,id) VALUES(?,?,?,?,?,?,?)').run(...args);
	return entry;
}

// Writes run inside the caller's transaction, including both sides of midnight.
export function createEntries(db: DatabaseSync, input: Input): Entry[] {
	if (input.source_ref) {
		const prior = db.prepare('SELECT * FROM time_entry WHERE date=? AND source_ref=?').get(input.date,input.source_ref);
		if (prior) return [unpack(prior)];
	}
	const now = nowISO();
	const duration = Math.min(input.duration_min, 1440 - input.start_min);
	const first = writeEntry(db, { ...input, duration_min: duration, created_at: now, updated_at: now, id: randomUUID() });
	if (duration === input.duration_min) return [first];
	const nextDay = parse(day, new Date(Date.parse(input.date) + 86400000).toISOString().slice(0,10));
	return [first, writeEntry(db, { ...first, date: nextDay, start_min: 0, duration_min: input.duration_min - duration, source_ref: null, id: randomUUID() })];
}
export function splitEntry(db: DatabaseSync, entry: Entry, at: number) {
	const end = entry.start_min + entry.duration_min;
	if (at <= entry.start_min || at >= end) throw badRequest('Split point must fall inside the entry');
	const updated_at = nowISO();
	return [
		writeEntry(db, { ...entry, duration_min: at - entry.start_min, updated_at }, true),
		writeEntry(db, { ...entry, id: randomUUID(), source_ref: null, start_min: at, duration_min: end-at, created_at: updated_at, updated_at })
	];
}
export function applySleep(db: DatabaseSync, date: string) {
	const window = settings(db).sleep[weekday(date)];
	if (!window) throw conflict('NO_SLEEP_SET', 'No sleep times are set for this weekday; set them in Settings first');
	const { start, end } = window;
	const periods = start < end ? [[start,end]] : [[0,end],[start,1440]];
	const existing = entries(db,date,date);
	const added: Entry[] = [];
	// Sleep counts as Sleep / Necessary while that bucket exists
	const bucket = hasBucket(db, 'necessary') ? 'necessary' : null;
	const fill = (a: number,b: number) => {
		if (b > a) added.push(...createEntries(db, parse(entryFields, { date, start_min:a, duration_min:b-a, title:'Sleep', category_id:'maintenance', bucket })));
	};
	for (const [a,b] of periods) {
		let cursor = a;
		for (const e of existing) {
			if (e.start_min >= b) break;
			fill(cursor,e.start_min);
			cursor = Math.max(cursor,e.start_min + e.duration_min);
		}
		fill(cursor,b);
	}
	return added;
}
