import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import type { exportGame, GameSettings } from '../src/game/model.ts';

type Snapshot = { settings: GameSettings; balance_milli: number; bank_sec: number; awards: Record<string, number>; seq: number; today: string; time_zone: string };
type Backup = { version: number; tasks: unknown[]; game?: ReturnType<typeof exportGame> } & Record<string, unknown>;
type Ev = { id: string; kind: string; points_milli: number; bank_sec: number; ref: string | null; title: string | null };

async function read<T>(response: Promise<Response> | Response): Promise<T> {
	const res = await response;
	expect(res.ok).toBe(true);
	return await res.json() as T;
}
function api() {
	const db = openDb(':memory:'), app = createApp(db);
	const request = (method: string, path: string, data?: unknown) =>
		app.request('/api' + path, { method, headers: { 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
	const snapshot = () => read<Snapshot>(request('GET', '/game'));
	const balance = async () => (await snapshot()).balance_milli;
	let clock = 0;
	const at = () => new Date(Date.UTC(2026, 11, 10, 0, 0, ++clock)).toISOString();
	/** Push field changes through /sync, each with a fresh, later timestamp */
	const change = (id: string, fields: Record<string, unknown>, updated_at = at()) =>
		read(request('POST', '/sync', { since: 0, changes: [{ id, updated_at, fields }] }));
	const settings = async (patch: Partial<GameSettings> = {}) => {
		const cur = (await snapshot()).settings;
		return read<GameSettings>(request('PUT', '/game/settings', { ...cur, ...patch, updated_at: at() }));
	};
	const enable = () => settings({ enabled: true });
	const events = async () => (await read<{ events: Ev[] }>(request('GET', '/game/events?limit=100'))).events;
	return { db, request, snapshot, balance, change, settings, enable, events, at };
}

describe('migrations', () => {
	it('a fresh database has task_schema 2, game_schema 4 and default settings', async () => {
		const { db, snapshot } = api();
		const meta = (k: string) => db.prepare('SELECT value FROM meta WHERE key=?').get(k)?.value;
		expect(meta('task_schema')).toBe(2);
		expect(meta('game_schema')).toBe(4);
		const cols = (db.prepare('PRAGMA table_info(task)').all() as { name: string }[]).map((c) => c.name);
		expect(cols).toContain('points');
		const s = await snapshot();
		expect(s.settings).toEqual({ enabled: false, default_points: 10, subtask_bonus: 5, work_rate: 0.2, price_per_min: 1, carry_cap: 100, tier_points: {}, updated_at: '1970-01-01T00:00:00.000Z' });
		expect(s).toMatchObject({ balance_milli: 0, bank_sec: 0, awards: {}, seq: 0 });
		expect(typeof s.today).toBe('string');
	});

	it('upgrades a task_schema 1 database in place', () => {
		const dir = mkdtempSync(join(tmpdir(), 'candy-game-'));
		const path = join(dir, 'v1.db');
		try {
			const old = new DatabaseSync(path);
			old.exec(`CREATE TABLE task (
				id TEXT PRIMARY KEY, parent_id TEXT, pos REAL NOT NULL DEFAULT 0, title TEXT NOT NULL,
				status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done','cancelled','delayed')),
				tier INTEGER CHECK (tier IS NULL OR tier >= 1), flag TEXT, note TEXT, source TEXT, source_ref TEXT UNIQUE,
				created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT, deleted_at TEXT, fa TEXT NOT NULL DEFAULT '{}', rev INTEGER NOT NULL
			);
			CREATE TABLE meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
			INSERT INTO meta VALUES ('rev', 1), ('task_schema', 1);
			INSERT INTO task (id,title,created_at,updated_at,rev) VALUES ('old','Old task','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z',1);`);
			old.close();
			const db = openDb(path);
			expect(db.prepare("SELECT value FROM meta WHERE key='task_schema'").get()!.value).toBe(2);
			expect(db.prepare("SELECT title, points FROM task WHERE id='old'").get()).toEqual({ title: 'Old task', points: null });
			expect(() => db.prepare("UPDATE task SET points = 100001 WHERE id='old'").run()).toThrow(/CHECK/);
			db.close();
			// Reopening is a no-op
			const again = openDb(path);
			expect(again.prepare("SELECT value FROM meta WHERE key='task_schema'").get()!.value).toBe(2);
			again.close();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe('task awards', () => {
	it('game mode off earns nothing, and only completions after turning it on count', async () => {
		const { change, balance, enable, snapshot } = api();
		await change('a', { title: 'A', status: 'done' });
		expect(await balance()).toBe(0);
		await enable();
		// Edits to a task completed before game mode do not award it
		await change('a', { title: 'A2' });
		expect(await balance()).toBe(0);
		await change('b', { title: 'B', status: 'done' });
		expect(await balance()).toBe(10000);
		expect((await snapshot()).awards).toEqual({ b: 10000 });
	});

	it('pays the override, else the tier value, else the default 10', async () => {
		const { change, balance, enable, settings } = api();
		await enable();
		await settings({ tier_points: { '2': 30 } });
		await change('tiered', { title: 'T', tier: 2, status: 'done' });
		expect(await balance()).toBe(30000);
		await change('override', { title: 'O', tier: 2, points: 7, status: 'done' });
		expect(await balance()).toBe(37000);
		await change('plain', { title: 'P', tier: 3, status: 'done' });
		expect(await balance()).toBe(47000);
		// Unknown tier id: worth the default
		await change('ghost', { title: 'G', tier: 99, status: 'done' });
		expect(await balance()).toBe(57000);
	});

	it('reversals: done → todo → done, done → cancelled, and unchecking while off', async () => {
		const { change, balance, enable, settings, events } = api();
		await enable();
		await change('a', { title: 'A', status: 'done' });
		await change('a', { status: 'todo' });
		expect(await balance()).toBe(0);
		await change('a', { status: 'done' });
		expect(await balance()).toBe(10000);
		await change('a', { status: 'cancelled' });
		expect(await balance()).toBe(0);
		await change('a', { status: 'done' });
		expect(await balance()).toBe(10000);
		await settings({ enabled: false });
		await change('a', { status: 'todo' });
		expect(await balance()).toBe(0);
		// Re-completing while off earns nothing
		await change('a', { status: 'done' });
		expect(await balance()).toBe(0);
		expect((await events()).map((e) => e.kind)).toEqual(['task_reverse', 'task', 'task_reverse', 'task', 'task_reverse', 'task']);
	});

	it('sync: out-of-order changes and replays converge on one award', async () => {
		const { request, balance, enable, at, snapshot } = api();
		await enable();
		const t1 = at(), t2 = at(), t3 = at();
		const create = { id: 'a', updated_at: t1, fields: { title: 'A' } };
		const done = { id: 'a', updated_at: t3, fields: { status: 'done' } };
		const undo = { id: 'a', updated_at: t2, fields: { status: 'todo' } };
		await read(request('POST', '/sync', { changes: [create, done] }));
		expect(await balance()).toBe(10000);
		// An older "todo" from another device arrives late: field-level LWW drops it, so the award stays
		await read(request('POST', '/sync', { changes: [undo] }));
		expect(await balance()).toBe(10000);
		// Replaying the whole batch changes nothing
		await read(request('POST', '/sync', { changes: [create, done, undo] }));
		expect(await balance()).toBe(10000);
		expect((await snapshot()).awards).toEqual({ a: 10000 });
	});

	it('subtask bonus, and undo of a completion nets to 0', async () => {
		const { change, balance, enable, events } = api();
		await enable();
		await change('p', { title: 'P' });
		await change('c1', { title: 'C1', parent_id: 'p' });
		await change('c2', { title: 'C2', parent_id: 'p', points: 50 });
		await change('c1', { status: 'done' });
		expect(await balance()).toBe(5000);
		// Completing the parent auto-checks the remaining subtask (overrides on subtasks are ignored)
		await change('p', { status: 'done' });
		await change('c2', { status: 'done' });
		expect(await balance()).toBe(20000);
		// Undo reverses only what that completion newly finished
		await change('p', { status: 'todo' });
		await change('c2', { status: 'todo' });
		expect(await balance()).toBe(5000);
		await change('c1', { status: 'todo' });
		expect(await balance()).toBe(0);
		expect((await events()).find((e) => e.kind === 'subtask')).toMatchObject({ ref: 'c2', title: 'C2' });
	});

	it('changing a done task override adjusts it; a tier value change is not retroactive', async () => {
		const { change, balance, enable, settings, snapshot, events } = api();
		await enable();
		await settings({ tier_points: { '1': 20 } });
		await change('a', { title: 'A', tier: 1, status: 'done' });
		expect(await balance()).toBe(20000);
		await change('a', { points: 35 });
		expect(await balance()).toBe(35000);
		expect((await events())[0]).toMatchObject({ kind: 'task_adjust', points_milli: 15000 });
		await change('a', { points: null });
		expect(await balance()).toBe(20000);
		await settings({ tier_points: { '1': 50 } });
		expect(await balance()).toBe(20000);
		expect((await snapshot()).awards).toEqual({ a: 20000 });
		// Moving it (outdent/indent) keeps the award as is
		await change('p', { title: 'P' });
		await change('a', { parent_id: 'p' });
		expect(await balance()).toBe(20000);
		// Uncheck takes back exactly what was awarded
		await change('a', { status: 'todo' });
		expect(await balance()).toBe(0);
	});

	it('a same-value points write or a cleared override never applies a later tier change', async () => {
		const { request, change, balance, enable, settings, events } = api();
		await enable();
		await settings({ tier_points: { '1': 10 } });
		await change('a', { title: 'A', tier: 1, status: 'done' });
		await settings({ tier_points: { '1': 50 } });
		// The field timestamp wins but the value is unchanged: no re-valuation
		await change('a', { points: null });
		expect(await balance()).toBe(10000);
		expect((await events()).some((e) => e.kind === 'task_adjust')).toBe(false);
		// Setting then clearing an override goes back to what it earned at completion
		await change('a', { points: 30 });
		expect(await balance()).toBe(30000);
		await change('a', { points: null });
		expect(await balance()).toBe(10000);
		// Same through REST (server clock, later than the synced changes above)
		await read(request('PATCH', '/tasks/a', { points: null }));
		expect(await balance()).toBe(10000);
	});

	it('soft-deleting a completed task takes its points back (subtree too); restoring earns them again', async () => {
		const { request, change, balance, enable } = api();
		await enable();
		await change('a', { title: 'A', status: 'done' });
		await change('s', { title: 'S', parent_id: 'a', status: 'done' });
		expect(await balance()).toBe(15000);
		expect((await request('DELETE', '/tasks/a')).status).toBe(204);
		expect(await balance()).toBe(0);
		// Undo through sync (later than the server-clock delete): both come back
		const later = (n: number) => new Date(Date.now() + n * 1000).toISOString();
		await change('a', { deleted_at: null }, later(1));
		await change('s', { deleted_at: null }, later(2));
		expect(await balance()).toBe(15000);
		// Deleting a task that is not done changes nothing; deleting while off still takes back
		await change('b', { title: 'B' });
		await change('b', { deleted_at: later(3) }, later(3));
		expect(await balance()).toBe(15000);
		await request('PUT', '/game/settings', { ...(await read<{ settings: GameSettings }>(request('GET', '/game'))).settings, enabled: false, updated_at: later(4) });
		await change('s', { deleted_at: later(5) }, later(5));
		expect(await balance()).toBe(10000);
	});

	it('the REST endpoints award too', async () => {
		const { request, balance, enable } = api();
		await enable();
		await read(request('POST', '/tasks', { id: 'r', title: 'R', points: 12 }));
		await read(request('PATCH', '/tasks/r', { status: 'done' }));
		expect(await balance()).toBe(12000);
	});
});

describe('work points and ledger events', () => {
	const session = (id: string, duration_sec: number) => ({ id, tier_id: null, kind: 'focus', date: '2026-12-10', start_min: 600, duration_sec });

	it('a work session earns points once, and nothing under 60 s or while off', async () => {
		const { request, balance, enable, events } = api();
		expect((await request('POST', '/focus/sessions', session('off', 1500))).status).toBe(201);
		expect(await balance()).toBe(0);
		await enable();
		expect((await request('POST', '/focus/sessions', session('s1', 1500))).status).toBe(201);
		expect(await balance()).toBe(5000);
		expect((await request('POST', '/focus/sessions', session('s1', 1500))).status).toBe(200);
		expect(await balance()).toBe(5000);
		await request('POST', '/focus/sessions', session('short', 59));
		expect(await balance()).toBe(5000);
		expect((await events()).map((e) => e.id)).toEqual(['work_s1']);
	});

	it('buy/spend events are idempotent, validated and accept an overspend', async () => {
		const { request, snapshot } = api();
		const buy = { id: 'b1', kind: 'buy', minutes: 30, cost_milli: 30000, date: '2026-12-10', minute: 600 };
		expect((await request('POST', '/game/events', buy)).status).toBe(201);
		expect((await request('POST', '/game/events', buy)).status).toBe(200);
		// Balance may go negative: buying is never rejected for a low balance
		expect(await snapshot()).toMatchObject({ balance_milli: -30000, bank_sec: 1800 });
		expect((await request('POST', '/game/events', { ...buy, id: 'b2', minutes: 7 })).status).toBe(400);
		expect((await request('POST', '/game/events', { ...buy, id: 'b3', minutes: 605 })).status).toBe(400);
		expect((await request('POST', '/game/events', { ...buy, id: 'b:4' })).status).toBe(400);
		const spend = { id: 'use_run1_0', kind: 'spend', seconds: 2000, ref: 'run1', date: '2026-12-10', minute: 610 };
		expect((await request('POST', '/game/events', spend)).status).toBe(201);
		expect((await request('POST', '/game/events', spend)).status).toBe(200);
		// Bought time is shown no lower than 0
		expect(await snapshot()).toMatchObject({ balance_milli: -30000, bank_sec: 0 });
		expect((await request('POST', '/game/events', { ...spend, id: 'use_run1_1', seconds: 0 })).status).toBe(400);
		expect((await request('POST', '/game/events', { ...spend, id: 'x', extra: 1 })).status).toBe(400);
		expect((await request('GET', '/game/events?limit=101')).status).toBe(400);
		const recent = await read<{ events: Ev[] }>(request('GET', '/game/events?limit=1'));
		expect(recent.events.map((e) => e.id)).toEqual(['use_run1_0']);
	});

	it('settings are last writer wins and drop unknown tiers', async () => {
		const { request, snapshot, at } = api();
		const base = (await snapshot()).settings;
		const older = at(), newer = at();
		const saved = await read<GameSettings>(request('PUT', '/game/settings', { ...base, enabled: true, work_rate: 0.5, tier_points: { '1': 15, '999': 3 }, updated_at: newer }));
		expect(saved).toMatchObject({ enabled: true, work_rate: 0.5, tier_points: { '1': 15 }, updated_at: newer });
		const stale = await read<GameSettings>(request('PUT', '/game/settings', { ...base, enabled: false, updated_at: older }));
		expect(stale).toEqual(saved);
		expect((await request('PUT', '/game/settings', { ...base, default_points: -1, updated_at: at() })).status).toBe(400);
		expect((await request('PUT', '/game/settings', { ...base, work_rate: 0.0001, updated_at: at() })).status).toBe(400);
		expect((await request('PUT', '/game/settings', { ...base, nope: 1, updated_at: at() })).status).toBe(400);
	});

	it('removing a tier drops its game value, so a reused id starts fresh', async () => {
		const { request, settings, snapshot } = api();
		await settings({ tier_points: { '8': 40 } });
		await read(request('DELETE', '/taxonomy/tiers/8'));
		expect((await snapshot()).settings.tier_points).toEqual({});
		await read(request('POST', '/taxonomy/tiers', { name: 'New', color: '#123456' }));
		expect((await snapshot()).settings.tier_points).toEqual({});
	});

	it('a new day keeps at most carry_cap points; skipped days expire once', async () => {
		const { db, request, snapshot, settings, events } = api();
		const buy = (id: string, cost_milli: number) => ({ id, kind: 'buy', minutes: 5, cost_milli, date: '2026-12-10', minute: 600 });
		const yesterday = () => db.prepare("UPDATE game_settings SET settled_date='2000-01-01' WHERE id=1").run();
		// A negative cost is rejected, so seed the balance with a work session instead
		await settings({ enabled: true, work_rate: 100 });
		await read(request('POST', '/focus/sessions', { id: 'big', tier_id: null, kind: 'focus', date: '2026-12-10', start_min: 600, duration_sec: 15000 }));
		expect((await snapshot()).balance_milli).toBe(25_000_000);
		// Same day: nothing expires
		expect((await snapshot()).balance_milli).toBe(25_000_000);
		yesterday();
		expect((await snapshot()).balance_milli).toBe(100_000);
		const [expire] = await events();
		expect(expire).toMatchObject({ kind: 'expire', points_milli: -24_900_000, minute: 0 });
		// Already settled today: a second read does not expire again
		expect((await snapshot()).balance_milli).toBe(100_000);
		// At or below the cap (or negative) nothing is taken
		yesterday();
		expect((await snapshot()).balance_milli).toBe(100_000);
		await request('POST', '/game/events', buy('b1', 150_000));
		yesterday();
		expect((await snapshot()).balance_milli).toBe(-50_000);
		// A custom cap, applied on the next rollover through any write path
		await read(request('POST', '/focus/sessions', { id: 'more', tier_id: null, kind: 'focus', date: '2026-12-10', start_min: 700, duration_sec: 600 }));
		await settings({ carry_cap: 20 });
		yesterday();
		await request('POST', '/game/events', buy('b2', 0));
		expect((await snapshot()).balance_milli).toBe(20_000);
		// Settings without carry_cap (older clients) keep the current cap
		const { carry_cap: _, ...old } = (await snapshot()).settings;
		expect(await read<GameSettings>(request('PUT', '/game/settings', { ...old, updated_at: new Date().toISOString() }))).toMatchObject({ carry_cap: 20 });
		expect((await request('PUT', '/game/settings', { ...old, carry_cap: 100001, updated_at: new Date().toISOString() })).status).toBe(400);
	});

	it('upgrades a game_schema 1 database without taking points today', () => {
		const dir = mkdtempSync(join(tmpdir(), 'candy-game-'));
		const path = join(dir, 'g1.db');
		try {
			const first = openDb(path);
			// Roll this database back to game_schema 1
			first.exec(`
				CREATE TABLE ge1 (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
					kind TEXT NOT NULL CHECK(kind IN ('task','subtask','task_reverse','task_adjust','work','buy','spend')),
					points_milli INTEGER NOT NULL, bank_sec INTEGER NOT NULL DEFAULT 0, ref TEXT NULL,
					date TEXT NOT NULL, minute INTEGER NOT NULL, created_at TEXT NOT NULL);
				DROP TABLE game_event; ALTER TABLE ge1 RENAME TO game_event; DROP TABLE game_held;
				ALTER TABLE game_settings DROP COLUMN settled_date; ALTER TABLE game_settings DROP COLUMN carry_cap;
				UPDATE meta SET value=1 WHERE key='game_schema';
				INSERT INTO game_event(id,kind,points_milli,date,minute,created_at) VALUES('w1','work',500000,'2026-12-10',0,'x');`);
			first.close();
			const db = openDb(path);
			expect(db.prepare("SELECT value FROM meta WHERE key='game_schema'").get()!.value).toBe(4);
			// v3 accepts 'reset' events
			db.prepare("INSERT INTO game_event(id,kind,points_milli,date,minute,created_at) VALUES('r1','reset',-1,'2026-12-10',0,'x')").run();
			expect(db.prepare('SELECT carry_cap, settled_date IS NOT NULL AS s FROM game_settings').get()).toEqual({ carry_cap: 100, s: 1 });
			expect(db.prepare('SELECT seq, points_milli FROM game_event').all()).toEqual([{ seq: 1, points_milli: 500000 }, { seq: 2, points_milli: -1 }]);
			db.close();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('reset points: balance to 0, earlier awards are forgotten, later ones count', async () => {
		const { request, change, balance, enable, events } = api();
		await enable();
		await change('a', { title: 'A', status: 'done' });
		await read(request('POST', '/game/events', { id: 'b1', kind: 'buy', minutes: 5, cost_milli: 5000, date: '2026-12-10', minute: 600 }));
		expect(await balance()).toBe(5000);
		expect(await read(request('POST', '/game/reset', { target: 'points' }))).toMatchObject({ event: { kind: 'reset', points_milli: -5000, bank_sec: 0, ref: 'points' } });
		const snap = await read<Snapshot>(request('GET', '/game'));
		expect(snap).toMatchObject({ balance_milli: 0, bank_sec: 300, awards: {} });
		expect((await events())[0]).toMatchObject({ kind: 'reset', title: null });
		// A task finished before the reset gives nothing back when unchecked or deleted
		await change('a', { status: 'todo' });
		expect(await balance()).toBe(0);
		await change('a', { status: 'done' });
		expect(await balance()).toBe(10000);
		// Nothing to reset: no event
		await read(request('POST', '/game/reset', { target: 'points' }));
		expect(await read(request('POST', '/game/reset', { target: 'points' }))).toEqual({ event: null });
	});

	it('reset time: bought free time to 0, an overspend included; points stay', async () => {
		const { request, snapshot, enable } = api();
		await enable();
		await read(request('POST', '/game/events', { id: 'b1', kind: 'buy', minutes: 5, cost_milli: 0, date: '2026-12-10', minute: 600 }));
		await read(request('POST', '/game/events', { id: 'u1', kind: 'spend', seconds: 400, ref: 'run', date: '2026-12-10', minute: 601 }));
		expect(await read(request('POST', '/game/reset', { target: 'time' }))).toMatchObject({ event: { kind: 'reset', points_milli: 0, bank_sec: 100, ref: 'time' } });
		await read(request('POST', '/game/events', { id: 'b2', kind: 'buy', minutes: 5, cost_milli: 0, date: '2026-12-10', minute: 602 }));
		expect((await snapshot()).bank_sec).toBe(300);
		expect(await read(request('POST', '/game/reset', { target: 'time' }))).toMatchObject({ event: { bank_sec: -300 } });
		expect((await snapshot()).bank_sec).toBe(0);
		expect((await request('POST', '/game/reset', { target: 'all' })).status).toBe(400);
	});

	it('unknown game paths return a JSON 404', async () => {
		const { request } = api();
		const res = await request('GET', '/game/nope');
		expect(res.status).toBe(404);
		expect(await res.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
	});
});

describe('backup', () => {
	it('round-trips the ledger; import never earns; older backups keep the current ledger', async () => {
		const src = api();
		await src.enable();
		await src.settings({ tier_points: { '2': 25 } });
		await src.change('a', { title: 'A', tier: 2, status: 'done' });
		await src.request('POST', '/game/events', { id: 'b1', kind: 'buy', minutes: 10, cost_milli: 10000, date: '2026-12-10', minute: 600 });
		const backup = await read<Backup>(src.request('GET', '/export'));
		expect(backup.game!.events).toHaveLength(2);
		expect(backup.game!.awards).toEqual([expect.objectContaining({ task_id: 'a', points_milli: 25000 })]);

		const fresh = api();
		await fresh.enable();
		const preview = await read<Record<string, unknown>>(fresh.request('POST', '/import?dry_run=1', backup));
		expect(preview.game_events).toBe(2);
		expect(await fresh.balance()).toBe(0);
		await read(fresh.request('POST', '/import', backup));
		expect((await read<Backup>(fresh.request('GET', '/export'))).game).toEqual(backup.game);
		expect(await fresh.balance()).toBe(15000);
		// The restored award still reverses on uncheck
		await fresh.change('a', { status: 'todo' }, new Date(Date.UTC(2027, 0, 1)).toISOString());
		expect(await fresh.balance()).toBe(-10000);

		// A backup without game data: done tasks are restored without earning and the ledger is untouched
		const { game: _g, ...old } = backup;
		const other = api();
		await other.enable();
		await other.request('POST', '/game/events', { id: 'keep', kind: 'buy', minutes: 5, cost_milli: 5000, date: '2026-12-10', minute: 600 });
		const before = (await read<Backup>(other.request('GET', '/export'))).game!;
		const dry = await read<Record<string, unknown>>(other.request('POST', '/import?dry_run=1', old));
		expect(dry.game_events).toBeUndefined();
		await read(other.request('POST', '/import', old));
		const after = (await read<Backup>(other.request('GET', '/export'))).game!;
		expect(after.events).toEqual(before.events);
		expect(after.awards).toEqual([]);

		// A version 3 backup without game data drops tier values of tiers it does not restore
		await other.settings({ tier_points: { '1': 50, '3': 40 } });
		const tax = (await read<Backup>(other.request('GET', '/export'))).taxonomy as { tiers: { id: number }[]; flags: unknown[] };
		await read(other.request('POST', '/import', { ...old, taxonomy: { ...tax, tiers: tax.tiers.filter((t) => t.id !== 3) } }));
		expect((await other.snapshot()).settings.tier_points).toEqual({ '1': 50 });

		// An invalid game block rejects the whole import
		const broken = { ...backup, game: { ...backup.game, events: [{ ...backup.game!.events[0], kind: 'bogus' }] } };
		expect((await other.request('POST', '/import', broken)).status).toBe(400);
	});
});
