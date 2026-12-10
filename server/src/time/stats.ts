import type { Entry, Tag } from './model.ts';
import { SKIPPED, type Category } from './categories.ts';

export function summarize(all: Entry[], tags: Tag[], days: number, categories: Category[]) {
	const byId = new Map(categories.map((c) => [c.id, c]));
	const entries = all.filter((e) => e.category_id !== SKIPPED);
	const spectrum = [0,0,0];
	const buckets = { necessary: 0, discretionary: 0, stolen: 0, sleep: 0 };
	const freeByDay = new Map<string, number>();
	const scores = new Map<string, number[]>();
	for (const e of entries) {
		const cat = byId.get(e.category_id);
		if (!cat) continue;
		const group = e.bucket ?? cat.bucket;
		buckets[group] += e.duration_min;
		if (group === 'discretionary') freeByDay.set(e.date, (freeByDay.get(e.date) ?? 0) + e.duration_min);
		(e.custom_weights ?? cat.weights).forEach((w,i) => spectrum[i] += w * e.duration_min);
		if (e.happiness !== null) {
			for (const id of e.tags) {
				if (!scores.has(id)) scores.set(id, []);
				scores.get(id)!.push(e.happiness);
			}
		}
	}
	const rated = entries.filter((e) => e.happiness !== null).sort((a,b) => b.happiness! - a.happiness!);
	const point = (e: Entry) => ({ id: e.id, date: e.date, title: e.title, happiness: e.happiness!, meaning: e.meaning });
	return {
		buckets, spectrum, total_min: Object.values(buckets).reduce((a,b) => a+b,0),
		days, target_days: [...freeByDay.values()].filter((n) => n >= 120 && n <= 300).length,
		highest: rated.length ? point(rated[0]) : null, lowest: rated.length ? point(rated[rated.length-1]) : null,
		high: rated.filter((e) => e.happiness! >= 8).slice(0,10).map(point),
		low: rated.filter((e) => e.happiness! <= 3).reverse().slice(0,10).map(point),
		points: rated.filter((e) => e.meaning).map(point),
		tags: tags.filter((t) => scores.has(t.id)).map((t) => {
			const s = scores.get(t.id)!;
			return { ...t, count: s.length, average: s.reduce((a,b) => a+b,0)/s.length };
		}).sort((a,b) => b.average-a.average)
	};
}
