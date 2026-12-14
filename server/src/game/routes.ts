// Game mode API: settings, balance snapshot and the points ledger (mounted at /api/game)
import type { DatabaseSync } from 'node:sqlite';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { tx } from '../db.ts';
import { badRequest } from '../lib/errors.ts';
import { today } from '../lib/time.ts';
import { TZ_APP } from '../config.ts';
import { parse } from '../focus/model.ts';
import { awards, clientEvent, eventInput, gameSettings, insertEvent, recentEvents, resetGame, resetInput, saveGameSettings, settingsInput, settleDay, totals } from './model.ts';

async function body(c: Context) {
	return c.req.json().catch(() => { throw badRequest('Request body must be JSON'); });
}

export function gameRoutes(db: DatabaseSync) {
	const r = new Hono();

	// One snapshot: settings, ledger totals and per-task awards (lets the client project queued task changes)
	// Every ledger read or write first applies the daily carry-over cap (settleDay)
	r.get('/', (c) => {
		tx(db, () => settleDay(db));
		return c.json({ settings: gameSettings(db), ...totals(db), awards: awards(db), today: today(), time_zone: TZ_APP });
	});

	r.put('/settings', async (c) => {
		const s = parse(settingsInput, await body(c));
		return c.json(tx(db, () => saveGameSettings(db, s)));
	});

	// Buy/spend from the client outbox: idempotent on id, never rejected for a low balance
	r.post('/events', async (c) => {
		const e = parse(eventInput, await body(c));
		const { row, inserted } = tx(db, () => { settleDay(db); return insertEvent(db, clientEvent(e)); });
		return c.json(row, inserted ? 201 : 200);
	});

	// Manual reset of the points balance or the bought free time (a compensating 'reset' event; null if nothing changed)
	r.post('/reset', async (c) => {
		const { target } = parse(resetInput, await body(c));
		return c.json({ event: tx(db, () => resetGame(db, target)) });
	});

	r.get('/events', (c) => {
		const limit = parse(z.coerce.number().int().min(1).max(100), c.req.query('limit') ?? 20);
		tx(db, () => settleDay(db));
		return c.json({ events: recentEvents(db, limit) });
	});

	return r;
}
