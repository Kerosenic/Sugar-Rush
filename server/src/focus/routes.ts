// Focus timer API: settings, recorded sessions and stats (mounted at /api/focus). Tiers are the task tiers (/api/taxonomy).
import type { DatabaseSync } from 'node:sqlite';
import { Hono, type Context } from 'hono';
import { tx } from '../db.ts';
import { badRequest } from '../lib/errors.ts';
import { nowISO, today } from '../lib/time.ts';
import { TZ_APP } from '../config.ts';
import { onSessionInserted } from '../game/model.ts';
import { hasTier } from '../taxonomy.ts';
import { logSession } from './journal.ts';
import { day, getSession, insertSession, parse, saveSettings, sessionSchema, settings, settingsSchema, stats, type Session } from './model.ts';

async function body(c: Context) {
	return c.req.json().catch(() => { throw badRequest('Request body must be JSON'); });
}

export function focusRoutes(db: DatabaseSync) {
	const r = new Hono();

	// today/time_zone let the client compute session dates in the journal timezone
	r.get('/config', (c) => c.json({ settings: settings(db), today: today(), time_zone: TZ_APP }));

	r.put('/settings', async (c) => {
		const s = parse(settingsSchema, await body(c));
		return c.json(tx(db, () => { saveSettings(db, s); return settings(db); }));
	});

	r.post('/sessions', async (c) => {
		const s = parse(sessionSchema, await body(c));
		return tx(db, () => {
			const existing = getSession(db, s.id);
			if (existing) return c.json(existing, 200);
			let { tier_id, task_id, tags } = s;
			if (s.kind === 'break') {
				// Breaks go under the break tier chosen in the timer settings, with no task or crafts
				tier_id = settings(db).break_tier; task_id = null; tags = [];
			} else {
				// A picked task decides the tier (its current one); a tier deleted while offline becomes untiered
				const task = task_id ? db.prepare('SELECT tier FROM task WHERE id=? AND deleted_at IS NULL').get(task_id) as { tier: number | null } | undefined : undefined;
				if (task) tier_id = task.tier;
				if (tier_id !== null && !hasTier(db, tier_id)) tier_id = null;
			}
			const row: Session = { ...s, tier_id, task_id, tags, legacy_tier_id: null, created_at: nowISO() };
			insertSession(db, row);
			logSession(db, row);
			// Work points: only on first insert, so a retried POST never pays twice
			if (row.kind !== 'break') onSessionInserted(db, row);
			return c.json(row, 201);
		});
	});

	r.get('/stats', (c) => c.json(stats(db, parse(day, c.req.query('date') ?? today()))));
	return r;
}
