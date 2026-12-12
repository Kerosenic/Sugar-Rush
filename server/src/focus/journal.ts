// Every recorded timer run is also written to the time journal, filling only the empty minutes of its span
// (existing entries are never changed), like "Fill in sleep". Runs in the caller's transaction.
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { nowISO } from '../lib/time.ts';
import { listTiers } from '../taxonomy.ts';
import { entries, writeEntry } from '../time/entries.ts';
import { entryFields, parse } from '../time/model.ts';
import { tierCategoryId, UNTIERED } from '../time/categories.ts';
import type { Session } from './model.ts';

const MODE_TITLE: Record<Session['kind'], string> = { focus: 'Focus', stopwatch: 'Stopwatch', break: 'Break' };

const nextDay = (date: string) => new Date(Date.parse(date + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);

/** Title: the task's, else the tier's name, else the mode */
function title(db: DatabaseSync, s: Session, tierName: string | undefined) {
	const task = s.task_id ? db.prepare('SELECT title FROM task WHERE id=? AND deleted_at IS NULL').get(s.task_id) as { title: string } | undefined : undefined;
	return (task?.title.trim() || tierName || MODE_TITLE[s.kind]).slice(0, 500);
}

/** Write the run into the journal; returns the entries added (none when its whole span was already logged) */
export function logSession(db: DatabaseSync, s: Session) {
	const tier = s.tier_id === null ? undefined : listTiers(db).find((t) => t.id === s.tier_id);
	const category_id = tier ? tierCategoryId(tier.id) : UNTIERED;
	const known = db.prepare('SELECT 1 FROM time_tag WHERE id=?');
	const base = parse(entryFields, {
		date: s.date, start_min: 0, duration_min: 1, category_id, title: title(db, s, tier?.name),
		task_id: s.task_id, tags: s.tags.filter((t) => known.get(t))
	});
	const now = nowISO();
	const added: ReturnType<typeof writeEntry>[] = [];
	let piece = 0;
	let date = s.date, start = s.start_min;
	let left = Math.max(1, Math.round(s.duration_sec / 60));
	while (left > 0) {
		const end = Math.min(1440, start + left);
		const fill = (a: number, b: number) => {
			if (b <= a) return;
			// source_ref is unique per day, so each piece of a run gets its own
			added.push(writeEntry(db, { ...base, date, start_min: a, duration_min: b - a, source_ref: `focus:${s.id}:${piece++}`, id: randomUUID(), created_at: now, updated_at: now }));
		};
		let cursor = start;
		for (const e of entries(db, date, date)) {
			if (e.start_min >= end) break;
			fill(cursor, Math.min(e.start_min, end));
			cursor = Math.max(cursor, e.start_min + e.duration_min);
		}
		fill(cursor, end);
		left -= end - start;
		date = nextDay(date);
		start = 0;
	}
	return added;
}
