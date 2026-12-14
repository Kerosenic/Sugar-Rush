import type { Bucket, Entry, Tag } from './model.ts';
import { SKIPPED, type Category } from './categories.ts';

/** Most entries listed per happiness × meaning cell, and most activities (by title) returned */
const CELL_ENTRIES = 50, ACTIVITIES = 50;

export interface Range { from: string; to: string; days: number; off: Set<string> }

/** Running sums for time-weighted averages: every entry counts toward time, rated ones toward their score */
interface Tally { minutes: number; count: number; rated: number; rated_min: number; happiness: number; meaning_min: number; meaning: number }
const tally = (): Tally => ({ minutes: 0, count: 0, rated: 0, rated_min: 0, happiness: 0, meaning_min: 0, meaning: 0 });
function add(t: Tally, e: Entry, minutes = e.duration_min) {
	t.minutes += minutes;
	t.count++;
	if (e.happiness !== null) { t.rated++; t.rated_min += minutes; t.happiness += e.happiness * minutes; }
	if (e.meaning !== null) { t.meaning_min += minutes; t.meaning += e.meaning * minutes; }
}
const round = (n: number) => Math.round(n * 100) / 100;
/** Count, minutes and time-weighted average happiness and meaning (null when nothing is rated) */
const scores = (t: Tally) => ({
	minutes: t.minutes, count: t.count, rated: t.rated,
	happiness: t.rated_min ? round(t.happiness / t.rated_min) : null,
	meaning: t.meaning_min ? round(t.meaning / t.meaning_min) : null
});
const bump = (map: Record<string, number>, key: string, n: number) => { map[key] = (map[key] ?? 0) + n; };
const datesBetween = (from: string, to: string) => {
	const out: string[] = [];
	for (let t = Date.parse(from); t <= Date.parse(to); t += 86400000) out.push(new Date(t).toISOString().slice(0, 10));
	return out;
};

/**
 * Review summary for a date range. `all` must already leave out offline days (listed in `range.off`).
 * Bucket keys use '' for entries with no bucket.
 */
export function summarize(all: Entry[], tags: Tag[], range: Range, categories: Category[], bucketList: Bucket[]) {
	const byId = new Map(categories.map((c) => [c.id, c]));
	const known = new Set(bucketList.map((b) => b.id));
	const bucketOf = (e: Entry) => e.bucket !== null && known.has(e.bucket) ? e.bucket : '';
	const counted = all.filter((e) => e.category_id !== SKIPPED && byId.has(e.category_id));
	const skippedMin = all.reduce((sum, e) => sum + (e.category_id === SKIPPED ? e.duration_min : 0), 0);

	const total = tally();
	const buckets = new Map(bucketList.map((b) => [b.id, 0]));
	let unbucketed = 0, reviewed = 0;
	const tagTally = new Map<string, Tally>();
	const categoryTally = new Map<string, Tally>();
	const titles = new Map<string, { title: string; tally: Tally; categories: Record<string, number> }>();
	const cells = new Map<string, { happiness: number; meaning: number; tally: Tally; entries: Entry[] }>();
	const hours = Array.from({ length: 24 }, () => ({ tally: tally(), buckets: {} as Record<string, number>, categories: {} as Record<string, number> }));

	for (const e of counted) {
		add(total, e);
		if (e.reviewed_at) reviewed++;
		const bucket = bucketOf(e);
		if (bucket) buckets.set(bucket, buckets.get(bucket)! + e.duration_min); else unbucketed += e.duration_min;
		for (const id of e.tags) {
			if (!tagTally.has(id)) tagTally.set(id, tally());
			add(tagTally.get(id)!, e);
		}
		if (!categoryTally.has(e.category_id)) categoryTally.set(e.category_id, tally());
		add(categoryTally.get(e.category_id)!, e);
		const key = e.title.trim().toLowerCase();
		if (!titles.has(key)) titles.set(key, { title: e.title.trim(), tally: tally(), categories: {} });
		const activity = titles.get(key)!;
		add(activity.tally, e);
		bump(activity.categories, e.category_id, e.duration_min);
		if (e.happiness !== null && e.meaning !== null) {
			const cell = e.happiness + '/' + e.meaning;
			if (!cells.has(cell)) cells.set(cell, { happiness: e.happiness, meaning: e.meaning, tally: tally(), entries: [] });
			const c = cells.get(cell)!;
			add(c.tally, e);
			c.entries.push(e);
		}
		// Hour of day: an entry adds the minutes it overlaps each clock hour
		const end = e.start_min + e.duration_min;
		for (let h = Math.floor(e.start_min / 60); h < 24 && h * 60 < end; h++) {
			const minutes = Math.min(end, h * 60 + 60) - Math.max(e.start_min, h * 60);
			add(hours[h].tally, e, minutes);
			bump(hours[h].buckets, bucket, minutes);
			bump(hours[h].categories, e.category_id, minutes);
		}
	}

	const rated = counted.filter((e) => e.happiness !== null).sort((a, b) => b.happiness! - a.happiness!);
	const point = (e: Entry) => ({ id: e.id, date: e.date, title: e.title, happiness: e.happiness!, meaning: e.meaning });
	const byMinutes = <T extends { minutes: number }>(a: T, b: T) => b.minutes - a.minutes;
	const leading = (map: Record<string, number>) => Object.entries(map).sort((a, b) => b[1] - a[1])[0][0];
	const byDate = new Map<string, Entry[]>();
	for (const e of all) byDate.set(e.date, [...byDate.get(e.date) ?? [], e]);
	return {
		buckets: bucketList.map((b) => ({ ...b, minutes: buckets.get(b.id)! })), unbucketed_min: unbucketed,
		total_min: total.minutes, days: range.days,
		skipped_min: skippedMin,
		/** Entries counted (not skipped) and how many of them were reviewed */
		entries: total.count, reviewed,
		/** Time-weighted averages over the range, and how much time carries a happiness score */
		happiness: scores(total).happiness, meaning: scores(total).meaning, rated_min: total.rated_min,
		highest: rated.length ? point(rated[0]) : null, lowest: rated.length ? point(rated[rated.length-1]) : null,
		high: rated.filter((e) => e.happiness! >= 8).slice(0,10).map(point),
		low: rated.filter((e) => e.happiness! <= 3).reverse().slice(0,10).map(point),
		points: rated.filter((e) => e.meaning !== null).map(point),
		/** Every tag used in the range, most time first */
		tags: tags.filter((t) => tagTally.has(t.id)).map((t) => {
			const s = scores(tagTally.get(t.id)!);
			return { ...t, ...s, average: s.happiness };
		}).sort(byMinutes),
		/** One row per day in the range, oldest first: its blocks (skipped ones included) for the day-rows chart */
		daily: datesBetween(range.from, range.to).map((date) => ({
			date, off: range.off.has(date),
			blocks: (byDate.get(date) ?? []).map((e) => ({ id: e.id, start_min: e.start_min, duration_min: e.duration_min,
				title: e.title, category_id: e.category_id, bucket: e.category_id === SKIPPED ? '' : bucketOf(e) }))
		})),
		/** Minutes logged per clock hour (0-23) summed over the range, split by bucket and category, with average happiness */
		hours: hours.map((h) => ({ minutes: h.tally.minutes, happiness: scores(h.tally).happiness, buckets: h.buckets, categories: h.categories })),
		/** Non-empty happiness × meaning cells with their entries (newest first, at most 50 listed) */
		grid: [...cells.values()].map((c) => ({
			happiness: c.happiness, meaning: c.meaning, minutes: c.tally.minutes, count: c.tally.count,
			entries: c.entries.toSorted((a, b) => b.date.localeCompare(a.date) || b.start_min - a.start_min).slice(0, CELL_ENTRIES)
				.map((e) => ({ id: e.id, date: e.date, start_min: e.start_min, duration_min: e.duration_min, title: e.title }))
		})),
		/** Time per event title (case-insensitive), most time first; each takes the category it spent the most time in */
		activities: [...titles.values()].map((a) => ({ title: a.title, category_id: leading(a.categories), ...scores(a.tally) }))
			.sort(byMinutes).slice(0, ACTIVITIES),
		activity_count: titles.size,
		categories: [...categoryTally].map(([id, t]) => ({ id, ...scores(t) })).sort(byMinutes)
	};
}
