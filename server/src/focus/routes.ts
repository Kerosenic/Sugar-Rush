// Focus timer API: tiers, settings, recorded sessions and stats (mounted at /api/focus)
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Hono, type Context } from 'hono';
import { tx } from '../db.ts';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { nowISO, today } from '../lib/time.ts';
import { TZ_APP } from '../config.ts';
import { onSessionInserted } from '../game/model.ts';
import { activeTiers, asTier, day, insertSession, parse, saveSettings, sessionSchema, settings, settingsSchema, stats, tierCreate, tierPatch, type Session, type TierRow } from './model.ts';

async function body(c: Context) {
	return c.req.json().catch(() => { throw badRequest('Request body must be JSON'); });
}

export function focusRoutes(db: DatabaseSync) {
	const r = new Hono();
	const tierRow = (id: string) => db.prepare('SELECT * FROM focus_tier WHERE id=?').get(id) as unknown as TierRow | undefined;

	// today/time_zone let the client compute session dates in the journal timezone
	r.get('/config', (c) => c.json({ tiers: activeTiers(db), settings: settings(db), today: today(), time_zone: TZ_APP }));

	r.post('/tiers', async (c) => {
		const t = parse(tierCreate, await body(c));
		return c.json(tx(db, () => {
			const id = t.id ?? randomUUID();
			const existing = tierRow(id);
			if (existing) {
				if (existing.deleted_at) throw conflict('TIER_DELETED', 'This tier was deleted');
				return asTier(existing); // Retried create: idempotent on id
			}
			const sort = (db.prepare('SELECT COALESCE(MAX(sort),0)+1 AS n FROM focus_tier').get() as { n: number }).n;
			db.prepare('INSERT INTO focus_tier(id,name,color,sort,deleted_at,updated_at) VALUES(?,?,?,?,NULL,?)').run(id, t.name, t.color, sort, nowISO());
			return asTier(tierRow(id)!);
		}), 201);
	});

	r.patch('/tiers/:id', async (c) => {
		const p = parse(tierPatch, await body(c));
		return c.json(tx(db, () => {
			const t = tierRow(c.req.param('id'));
			if (!t || t.deleted_at) throw notFound('Tier');
			db.prepare('UPDATE focus_tier SET name=?,color=?,updated_at=? WHERE id=?').run(p.name ?? t.name, p.color ?? t.color, nowISO(), t.id);
			return asTier(tierRow(t.id)!);
		}));
	});

	// Soft delete only: recorded sessions keep their tier reference
	r.delete('/tiers/:id', (c) => {
		tx(db, () => {
			const t = tierRow(c.req.param('id'));
			if (!t) throw notFound('Tier');
			if (!t.deleted_at) db.prepare('UPDATE focus_tier SET deleted_at=?,updated_at=? WHERE id=?').run(nowISO(), nowISO(), t.id);
		});
		return c.body(null, 204);
	});

	r.put('/settings', async (c) => {
		const s = parse(settingsSchema, await body(c));
		saveSettings(db, s);
		return c.json(settings(db));
	});

	r.post('/sessions', async (c) => {
		const s = parse(sessionSchema, await body(c));
		return tx(db, () => {
			const existing = db.prepare('SELECT * FROM focus_session WHERE id=?').get(s.id) as unknown as Session | undefined;
			if (existing) return c.json(existing, 200);
			if (s.tier_id !== null && !tierRow(s.tier_id)) throw badRequest('Unknown tier');
			const row: Session = { ...s, created_at: nowISO() };
			insertSession(db, row);
			onSessionInserted(db, row); // Work points: only on first insert, so a retried POST never pays twice
			return c.json(row, 201);
		});
	});

	r.get('/stats', (c) => c.json(stats(db, parse(day, c.req.query('date') ?? today()))));
	return r;
}
