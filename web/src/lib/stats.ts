// Local stats: candy jar numbers computed straight from the frontend task table, no network (works offline, updates the moment you check something off)
import type { Candy, Stats, Task } from './api.ts';

const TZ = 'Asia/Shanghai';
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

/** ISO timestamp -> YYYY-MM-DD in the business timezone */
export const dayOf = (iso: string) => dayFmt.format(new Date(iso));

export const addDays = (day: string, n: number) => {
	const d = new Date(day + 'T00:00:00Z');
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
};

/** Monday starts the week */
const weekStart = (day: string) => addDays(day, -(((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7)));

/**
 * Days in a row with at least one completion, counting back from today. If nothing is done today (or today is offline),
 * start from yesterday so the streak is not broken yet. Offline days are passed over: they neither add nor break.
 */
export function streakFrom(heat: Record<string, number>, today: string, offline: ReadonlySet<string>): number {
	let streak = 0;
	let cur = heat[today] ? today : addDays(today, -1);
	// Ends: both sets of days are finite, so walking back always reaches an empty day that is not offline
	for (;;) {
		if (offline.has(cur)) cur = addDays(cur, -1);
		else if (heat[cur]) { streak++; cur = addDays(cur, -1); }
		else return streak;
	}
}

/** Completions on offline days are left out of everything: totals, today/week, heatmap, streak, timeline, jar */
export function statsFrom(all: Task[], now = new Date(), offline: ReadonlySet<string> = new Set()): Stats {
	const rows = all
		.filter((t) => !t.deleted_at && t.status === 'done' && t.completed_at)
		.filter((t) => t.completed_at! < '2000-01-01' || !offline.has(dayOf(t.completed_at!)))
		.sort((a, b) => (b.completed_at! > a.completed_at! ? 1 : -1));

	const today = dayOf(now.toISOString());
	const ws = weekStart(today);
	const top = rows.filter((t) => t.parent_id == null);
	// Imported historical tasks have no real completion time (sentinel 1970): counted in totals only, kept out of today/week/heatmap/streak/timeline
	const dated = rows.filter((t) => t.completed_at! >= '2000-01-01');

	const heat: Record<string, number> = {};
	for (const t of dated) {
		const d = dayOf(t.completed_at!);
		heat[d] = (heat[d] ?? 0) + 1;
	}

	const streak = streakFrom(heat, today, offline);

	const by_tier: Record<string, number> = { other: 0 };
	for (const t of top) {
		const key = t.tier ? String(t.tier) : 'other';
		by_tier[key] = (by_tier[key] ?? 0) + 1;
	}

	return {
		today,
		total: top.length,
		today_done: dated.filter((t) => dayOf(t.completed_at!) === today).length,
		week_done: dated.filter((t) => dayOf(t.completed_at!) >= ws).length,
		streak,
		by_tier,
		heat,
		// Today's jar: only candies completed today (business timezone). Main tasks and subtasks both drop a candy;
		// subtasks are flagged so the jar draws them smaller. Lasting keepsakes live in the rainbow jar instead
		candies: offline.has(today) ? [] : candiesOn(all, today),
		timeline: dated.slice(0, 200).map((t) => ({ id: t.id, title: t.title, tier: t.tier, parent_id: t.parent_id, completed_at: t.completed_at! }))
	};
}

/** One day's jar (YYYY-MM-DD, business timezone): every task and subtask completed that day, newest first */
export function candiesOn(all: Task[], day: string): Candy[] {
	const kids = new Map<string, number>();
	for (const t of all) if (t.parent_id && !t.deleted_at) kids.set(t.parent_id, (kids.get(t.parent_id) ?? 0) + 1);

	// Subtasks usually carry no tier of their own: color them by the nearest ancestor that has one
	const byId = new Map(all.map((t) => [t.id, t]));
	const tierOf = (t: Task) => {
		let cur: Task | undefined = t;
		for (let hops = 0; cur && hops < 50; hops++) {
			if (cur.tier) return cur.tier;
			cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
		}
		return null;
	};

	return all
		.filter((t) => !t.deleted_at && t.status === 'done' && t.completed_at && t.completed_at >= '2000-01-01' && dayOf(t.completed_at) === day)
		.sort((a, b) => (b.completed_at! > a.completed_at! ? 1 : -1))
		.slice(0, 300)
		.map((t) => ({ id: t.id, title: t.title, tier: tierOf(t), subs: kids.get(t.id) ?? 0, completed_at: t.completed_at!, sub: t.parent_id != null }));
}
