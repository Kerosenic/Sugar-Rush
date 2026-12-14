// API routes: sync, task queries, create/update/delete (session check already done in app.ts)
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { tx } from './db.ts';
import { computeStats } from './stats.ts';
import { exportTime, restoreTime, timeBackup } from './time/backup.ts';
import { detachTierSessions, exportFocus, focusBackup, restoreFocus } from './focus/model.ts';
import { detachTierCategory } from './time/categories.ts';
import { exportGame, gameBackup, pruneTierPoints, restoreGame } from './game/model.ts';
import { favoritesBackup, listFavorites, restoreFavorites } from './favorites.ts';
import { listOffline, offlineBackup, restoreOffline } from './offline.ts';
import { badRequest, notFound } from './lib/errors.ts';
import { nowISO } from './lib/time.ts';
import { STATUS, applyChange, changeSchema, changesSince, fieldsSchema, getTask, idSchema, nextPos, parseTitle, subtreeIds, toTask, type TaskRow } from './tasks.ts';
import { createFlag, createTier, flagInput, hasTier, listTaxonomy, listTiers, removeFlag, removeTier, restoreTaxonomy, taxonomyBackup, tierInput, updateFlag, updateTier } from './taxonomy.ts';

async function json(c: Context): Promise<Record<string, any>> {
	const b = await c.req.json().catch(() => ({}));
	return b && typeof b === 'object' ? b : {};
}

function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
	const p = schema.safeParse(data);
	if (!p.success) throw badRequest('Invalid parameters', p.error.issues);
	return p.data;
}

/** Maintain completed_at alongside status changes (only filled in when the caller did not set it) */
function withCompletion(f: Record<string, any>, now: string): Record<string, any> {
	if (f.status === undefined || f.completed_at !== undefined) return f;
	return { ...f, completed_at: f.status === 'done' ? now : null };
}

export function routes(db: DatabaseSync) {
	const r = new Hono();

	// -- Sync: GET pulls the delta; POST submits a batch of changes and returns the delta
	r.get('/sync', (c) => {
		const since = Number(c.req.query('since') ?? 0);
		if (!Number.isInteger(since) || since < 0) throw badRequest('since must be a non-negative integer');
		return c.json(changesSince(db, since));
	});

	r.post('/sync', async (c) => {
		const b = parse(z.object({ since: z.number().int().min(0).default(0), changes: z.array(changeSchema).max(500) }), await json(c));
		tx(db, () => {
			for (const ch of b.changes) applyChange(db, ch);
		});
		return c.json(changesSince(db, b.since));
	});

	// -- Queries (for the frontend and the Agent to read)
	r.get('/tasks', (c) => {
		const { status, tier, parent_id } = c.req.query();
		const w = ['deleted_at IS NULL'];
		const a: (string | number)[] = [];
		if (status) {
			if (!(STATUS as readonly string[]).includes(status)) throw badRequest('Invalid status');
			w.push('status = ?');
			a.push(status);
		}
		if (tier) {
			const n = Number(tier);
			if (!Number.isInteger(n) || n < 1) throw badRequest('tier must be a positive integer');
			w.push('tier = ?');
			a.push(n);
		}
		if (parent_id === 'null') w.push('parent_id IS NULL');
		else if (parent_id) {
			w.push('parent_id = ?');
			a.push(parent_id);
		}
		const rows = db.prepare(`SELECT t.* FROM task t LEFT JOIN task_tier tt ON tt.id = t.tier WHERE ${w.map((x) => 't.' + x).join(' AND ')} ORDER BY COALESCE(tt.pos, 1e9), t.pos`).all(...a) as unknown as TaskRow[];
		return c.json({ tasks: rows.map(toTask) });
	});

	// -- Create: with a source_ref that already exists, return the existing record (idempotent)
	r.post('/tasks', async (c) => {
		const { id: rawId, ...rest } = await json(c);
		const id = rawId === undefined ? randomUUID() : parse(idSchema, rawId);
		const f: Record<string, any> = parse(fieldsSchema, rest);
		if (!f.title) throw badRequest('Missing title');
		if (typeof f.source_ref === 'string') {
			const dup = db.prepare('SELECT * FROM task WHERE source_ref = ?').get(f.source_ref) as TaskRow | undefined;
			if (dup) return c.json(toTask(dup));
		}
		const now = nowISO();
		if (f.parent_id == null && f.tier === undefined) {
			const parsed = parseTitle(f.title);
			// A 'T2 ' prefix only means a tier while that tier still exists; otherwise it stays part of the title
			if (parsed.tier !== null && hasTier(db, parsed.tier)) Object.assign(f, parsed);
			else f.title = f.title.trim();
		}
		f.pos ??= nextPos(db, f.parent_id ?? null);
		f.created_at ??= now;
		tx(db, () => applyChange(db, { id, updated_at: now, fields: withCompletion(f, now) }));
		return c.json(toTask(getTask(db, id)!), 201);
	});

	// -- Update: status, title, tier, flags, ordering, parent
	r.patch('/tasks/:id', async (c) => {
		const id = c.req.param('id');
		if (!getTask(db, id)) throw notFound('Task');
		const f: Record<string, any> = parse(fieldsSchema, await json(c));
		const now = nowISO();
		tx(db, () => applyChange(db, { id, updated_at: now, fields: withCompletion(f, now) }));
		return c.json(toTask(getTask(db, id)!));
	});

	// -- Tier and flag definitions (user-named, user-colored). Every mutation returns the whole set
	r.get('/taxonomy', (c) => c.json(listTaxonomy(db)));
	r.post('/taxonomy/tiers', async (c) => {
		const input = parse(tierInput, await json(c));
		return c.json(tx(db, () => createTier(db, input)), 201);
	});
	r.put('/taxonomy/tiers/:id', async (c) => {
		const input = parse(tierInput, await json(c));
		return c.json(tx(db, () => updateTier(db, c.req.param('id'), input)));
	});
	r.delete('/taxonomy/tiers/:id', (c) => c.json(tx(db, () => {
		const tier = listTiers(db).find((t) => String(t.id) === c.req.param('id'));
		const result = removeTier(db, c.req.param('id'));
		// Journal entries and timer sessions under it keep their time, detached from the reusable tier id
		if (tier) { detachTierCategory(db, tier); detachTierSessions(db, tier); }
		return result;
	})));
	r.post('/taxonomy/flags', async (c) => {
		const input = parse(flagInput, await json(c));
		return c.json(tx(db, () => createFlag(db, input)), 201);
	});
	r.put('/taxonomy/flags/:id', async (c) => {
		const input = parse(flagInput, await json(c));
		return c.json(tx(db, () => updateFlag(db, c.req.param('id'), input)));
	});
	r.delete('/taxonomy/flags/:id', (c) => c.json(tx(db, () => removeFlag(db, c.req.param('id')))));

	// -- Candy jar stats
	r.get('/stats', (c) => c.json(computeStats(db)));

	// -- Full backup (includes soft-deleted rows, so every client syncs consistently after a restore)
	r.get('/export', (c) => {
		const rows = db.prepare('SELECT * FROM task ORDER BY created_at').all() as unknown as TaskRow[];
		c.header('Content-Disposition', 'attachment; filename="sugar-rush-backup.json"');
		return c.json({ version: 3, exported_at: nowISO(), tasks: rows.map(toTask), time: exportTime(db), taxonomy: listTaxonomy(db), focus: exportFocus(db), game: exportGame(db), favorites: listFavorites(db), offline_days: listOffline(db) });
	});

	// -- Restore: dry_run=1 previews only; otherwise replaces the whole database and assigns each task a new rev
	r.post('/import', async (c) => {
		const tasks = z.array(z.object({ id: idSchema, updated_at: z.string().max(40), fields: z.undefined().optional() }).passthrough()).max(20000);
		const b = parse(z.discriminatedUnion('version', [
			// `focus`, `game`, `favorites` and `offline_days` are optional: older backups without them keep the current focus data,
			// points ledger, rainbow jar and offline days
			z.object({ version: z.literal(1), tasks, focus: focusBackup.optional(), game: gameBackup.optional(), favorites: favoritesBackup.optional(), offline_days: offlineBackup.optional() }),
			z.object({ version: z.literal(2), tasks, time: timeBackup, focus: focusBackup.optional(), game: gameBackup.optional(), favorites: favoritesBackup.optional(), offline_days: offlineBackup.optional() }),
			z.object({ version: z.literal(3), tasks, time: timeBackup, taxonomy: taxonomyBackup, focus: focusBackup.optional(), game: gameBackup.optional(), favorites: favoritesBackup.optional(), offline_days: offlineBackup.optional() })
		]), await json(c));
		const items = b.tasks.map((t) => {
			const { id, updated_at, rev: _r, fa: _f, ...rest } = t as Record<string, any>;
			return { id: id as string, updated_at: updated_at as string, fields: parse(fieldsSchema, rest) };
		});
		for (const it of items) parse(changeSchema, it);
		const dry = c.req.query('dry_run') === '1';
		const current = db.prepare('SELECT COUNT(*) AS n FROM task WHERE deleted_at IS NULL').get()!.n;
		tx(db, () => {
			if (dry) db.exec('SAVEPOINT preview');
			db.exec('DELETE FROM task');
			const ids = new Set<string>();
			for (const it of items) {
				// Restoring never earns or reverses points: the ledger comes from the backup's game block (or stays as is)
				if (ids.has(it.id) || !applyChange(db, it, { game: false })) throw badRequest('Backup contains duplicate tasks');
				ids.add(it.id);
			}
			// Tiers first: journal entries may use tier categories, and the focus break tier must exist
			if (b.version === 3) {
				restoreTaxonomy(db, b.taxonomy);
				// Without a game block the current tier values stay, but only for tiers that still exist
				pruneTierPoints(db);
			}
			if (b.version !== 1) restoreTime(db, b.time);
			if (b.focus) restoreFocus(db, b.focus);
			if (b.game) restoreGame(db, b.game);
			// Without a favorites block the current rainbow jar is kept, minus candies whose task is no longer a completed main task
			restoreFavorites(db, b.favorites);
			restoreOffline(db, b.offline_days);
			if (dry) db.exec('ROLLBACK TO preview; RELEASE preview');
		});
		if (dry) return c.json({ dry_run:true, current, incoming:items.length, time_entries:b.version === 1 ? null : b.time.entries.length, ...(b.focus ? { focus_sessions: b.focus.sessions.length } : {}), ...(b.game ? { game_events: b.game.events.length } : {}) });
		return c.json({ dry_run: false, imported: items.length, ...changesSince(db, 0) });
	});

	// -- Delete: soft delete, including the whole subtree
	r.delete('/tasks/:id', (c) => {
		const id = c.req.param('id');
		if (!getTask(db, id)) throw notFound('Task');
		const now = nowISO();
		tx(db, () => {
			for (const sid of subtreeIds(db, id)) applyChange(db, { id: sid, updated_at: now, fields: { deleted_at: now } });
		});
		return c.body(null, 204);
	});

	return r;
}
