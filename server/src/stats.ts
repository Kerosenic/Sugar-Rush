// Candy jar stats: today/this-week completions, streak, heatmap, completion timeline, tier totals
import type { DatabaseSync } from 'node:sqlite';
import { TZ_APP } from './config.ts';
import { listTiers } from './taxonomy.ts';

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ_APP, year: 'numeric', month: '2-digit', day: '2-digit' });
/** ISO timestamp -> YYYY-MM-DD in the business timezone */
export const dayOf = (iso: string) => dayFmt.format(new Date(iso));

function addDays(day: string, n: number): string {
	const d = new Date(day + 'T00:00:00Z');
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
}

/** Monday starts the week */
function weekStart(day: string): string {
	const dow = (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7;
	return addDays(day, -dow);
}

/**
 * Days in a row with at least one completion, counting back from today. If nothing is done today (or today is offline),
 * it starts from yesterday so the streak is not broken yet. Offline days are passed over: they neither add nor break.
 */
export function streakFrom(heat: Record<string, number>, today: string, offline: Set<string>): number {
	let streak = 0;
	let cur = heat[today] ? today : addDays(today, -1);
	for (;;) {
		if (offline.has(cur)) cur = addDays(cur, -1);
		else if (heat[cur]) { streak++; cur = addDays(cur, -1); }
		else return streak;
	}
}

interface Done {
	id: string;
	title: string;
	tier: number | null;
	parent_id: string | null;
	completed_at: string;
	subs: number;
}

export function computeStats(db: DatabaseSync, now = new Date()) {
	const all = db
		.prepare(
			`SELECT t.id, t.title, t.tier, t.parent_id, t.completed_at,
			 (SELECT COUNT(*) FROM task c WHERE c.parent_id = t.id AND c.deleted_at IS NULL) AS subs
			 FROM task t WHERE t.status = 'done' AND t.completed_at IS NOT NULL AND t.deleted_at IS NULL
			 ORDER BY t.completed_at DESC`
		)
		.all() as unknown as Done[];
	// Offline days (switched off in the jar heatmap) count for nothing: their completions are left out of every number
	// below, and the streak passes over them without breaking. Inline SQL: offline.ts imports the game model, which imports this
	const offline = new Set((db.prepare('SELECT date FROM offline_day').all() as { date: string }[]).map((r) => r.date));
	const rows = all.filter((r) => r.completed_at < '2000-01-01' || !offline.has(dayOf(r.completed_at)));

	const today = dayOf(now.toISOString());
	const ws = weekStart(today);
	const top = rows.filter((r) => r.parent_id == null);
	// Imported historical tasks have no real completion time (sentinel 1970): counted in totals only, kept out of today/week/heatmap/streak/timeline
	const dated = rows.filter((r) => r.completed_at >= '2000-01-01');

	// Heatmap: all completed tasks (including subtasks) counted per day
	const heat: Record<string, number> = {};
	for (const r of dated) {
		const d = dayOf(r.completed_at);
		heat[d] = (heat[d] ?? 0) + 1;
	}

	const streak = streakFrom(heat, today, offline);

	const byTier: Record<string, number> = { other: 0 };
	for (const t of listTiers(db)) byTier[String(t.id)] = 0;
	for (const r of top) {
		const key = r.tier ? String(r.tier) : 'other';
		byTier[key] = (byTier[key] ?? 0) + 1;
	}

	return {
		today,
		total: top.length,
		today_done: dated.filter((r) => dayOf(r.completed_at) === today).length,
		week_done: dated.filter((r) => dayOf(r.completed_at) >= ws).length,
		streak,
		by_tier: byTier,
		heat,
		// Candy jar: completed top-level tasks, colored by tier and sized by subtask count
		candies: top.slice(0, 300).map((r) => ({ id: r.id, title: r.title, tier: r.tier, subs: r.subs, completed_at: r.completed_at })),
		// Timeline: the 200 most recent, including subtasks
		timeline: dated.slice(0, 200).map((r) => ({ id: r.id, title: r.title, tier: r.tier, parent_id: r.parent_id, completed_at: r.completed_at }))
	};
}
