import { expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import type { exportFocus, stats, Tier } from '../src/focus/model.ts';

type Stats = ReturnType<typeof stats>;
type Backup = { version: number; tasks: unknown[]; focus?: ReturnType<typeof exportFocus> } & Record<string, unknown>;
async function read<T>(response: Promise<Response> | Response): Promise<T> {
	const res = await response;
	expect(res.ok).toBe(true);
	return await res.json() as T;
}
function api() {
	const db = openDb(':memory:'), app = createApp(db);
	const request = (method: string, path: string, data?: unknown) =>
		app.request('/api' + path, { method, headers: { 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
	return { db, app, request };
}
const session = (id: string, tier_id: string | null, date: string, duration_sec: number, kind = 'focus') =>
	({ id, tier_id, kind, date, start_min: 600, duration_sec });

it('tiers are created, edited, ordered and soft deleted', async () => {
	const { db, request } = api();
	const config = await read<{ tiers: Tier[]; settings: Record<string, unknown> }>(request('GET', '/focus/config'));
	expect(config).toMatchObject({ tiers: [], settings: { work_min: 25, short_min: 5, long_min: 15, long_every: 4, auto_start: false } });
	const a = await read<Tier>(request('POST', '/focus/tiers', { id: 'deep', name: '  Deep work ', color: '#ff8800' }));
	expect(a).toMatchObject({ id: 'deep', name: 'Deep work', color: '#ff8800', sort: 1 });
	const b = await read<Tier>(request('POST', '/focus/tiers', { name: 'Study', color: '#00aa00' }));
	expect(b.sort).toBe(2);
	expect((await request('POST', '/focus/tiers', { name: 'x'.repeat(25), color: '#000000' })).status).toBe(400);
	expect((await request('POST', '/focus/tiers', { name: 'Bad', color: 'red' })).status).toBe(400);
	expect(await read<Tier>(request('PATCH', '/focus/tiers/deep', { color: '#112233' }))).toMatchObject({ name: 'Deep work', color: '#112233' });
	expect((await request('PATCH', '/focus/tiers/missing', { name: 'A' })).status).toBe(404);
	expect((await request('DELETE', '/focus/tiers/deep')).status).toBe(204);
	expect((await read<{ tiers: Tier[] }>(request('GET', '/focus/config'))).tiers.map((t) => t.id)).toEqual([b.id]);
	expect(db.prepare("SELECT deleted_at FROM focus_tier WHERE id='deep'").get()!.deleted_at).toBeTruthy();
	expect((await request('PATCH', '/focus/tiers/deep', { name: 'A' })).status).toBe(404);
	const s = { work_min: 50, short_min: 10, long_min: 30, long_every: 3, auto_start: true };
	expect(await read(request('PUT', '/focus/settings', s))).toEqual(s);
	expect((await request('PUT', '/focus/settings', { ...s, long_every: 1 })).status).toBe(400);
	expect((await request('PUT', '/focus/settings', { ...s, work_min: 181 })).status).toBe(400);
	expect((await read<{ settings: unknown }>(request('GET', '/focus/config'))).settings).toEqual(s);
});

it('session POST is idempotent on id and validates its tier', async () => {
	const { db, request } = api();
	await request('POST', '/focus/tiers', { id: 't1', name: 'One', color: '#123456' });
	const first = await request('POST', '/focus/sessions', session('s1', 't1', '2026-12-07', 1500));
	expect(first.status).toBe(201);
	const again = await request('POST', '/focus/sessions', { ...session('s1', 't1', '2026-12-07', 999) });
	expect(again.status).toBe(200);
	expect((await again.json() as { duration_sec: number }).duration_sec).toBe(1500);
	expect(db.prepare('SELECT COUNT(*) AS n FROM focus_session').get()!.n).toBe(1);
	expect((await request('POST', '/focus/sessions', session('s2', 'nope', '2026-12-07', 60))).status).toBe(400);
	expect((await request('POST', '/focus/sessions', session('s3', null, '2026-12-07', 0))).status).toBe(400);
	expect((await request('POST', '/focus/sessions', { ...session('s4', null, '2026-12-07', 60), start_min: 1440 })).status).toBe(400);
	expect((await request('POST', '/focus/sessions', session('s5', null, '2026-12-07', 60, 'break'))).status).toBe(400);
	// Deleted tiers remain referenceable (e.g. an offline session synced after deletion)
	await request('DELETE', '/focus/tiers/t1');
	expect((await request('POST', '/focus/sessions', session('s6', 't1', '2026-12-07', 60))).status).toBe(201);
});

it('stats split today, Monday..Sunday week and total', async () => {
	const { request } = api();
	await request('POST', '/focus/tiers', { id: 't1', name: 'One', color: '#123456' });
	await request('POST', '/focus/tiers', { id: 't2', name: 'Two', color: '#654321' });
	await request('POST', '/focus/tiers', { id: 'gone', name: 'Gone', color: '#000000' });
	await request('POST', '/focus/tiers', { id: 'gone-used', name: 'Gone used', color: '#000000' });
	// 2026-12-07 is a Monday; 2026-12-06 is the Sunday before it
	await request('POST', '/focus/sessions', session('a', 't1', '2026-12-06', 1000));
	await request('POST', '/focus/sessions', session('b', 't1', '2026-12-07', 200));
	await request('POST', '/focus/sessions', session('c', 't1', '2026-12-09', 30, 'stopwatch'));
	await request('POST', '/focus/sessions', session('d', 't1', '2026-12-13', 7));
	await request('POST', '/focus/sessions', session('e', 't1', '2026-12-14', 5000));
	await request('POST', '/focus/sessions', session('f', null, '2026-12-09', 90));
	await request('POST', '/focus/sessions', session('g', 'gone-used', '2026-12-01', 11));
	await request('DELETE', '/focus/tiers/gone');
	await request('DELETE', '/focus/tiers/gone-used');
	const s = await read<Stats>(request('GET', '/focus/stats?date=2026-12-09'));
	expect(s.week_start).toBe('2026-12-07');
	// Deleted tiers vanish from stats, along with their sessions (not folded into untiered)
	expect(s.tiers.map((t) => t.id)).toEqual(['t1', 't2']);
	expect(s.tiers[0]).toMatchObject({ today_sec: 30, week_sec: 237, total_sec: 6237, week_days: [200, 0, 30, 0, 0, 0, 7] });
	expect(s.tiers[1]).toMatchObject({ today_sec: 0, week_sec: 0, total_sec: 0 });
	expect(s.untiered).toEqual({ today_sec: 90, week_sec: 90, total_sec: 90, week_days: [0, 0, 90, 0, 0, 0, 0] });
	// Sunday belongs to the week that started the previous Monday
	const sun = await read<Stats>(request('GET', '/focus/stats?date=2026-12-06'));
	expect(sun.week_start).toBe('2026-11-30');
	expect(sun.tiers[0]).toMatchObject({ today_sec: 1000, week_sec: 1000, week_days: [0, 0, 0, 0, 0, 0, 1000] });
	expect((await request('GET', '/focus/stats?date=2026-02-30')).status).toBe(400);
});

it('backup round-trips focus data; older backups keep current focus data', async () => {
	const { request } = api();
	await request('POST', '/focus/tiers', { id: 't1', name: 'One', color: '#123456' });
	await request('POST', '/focus/tiers', { id: 't2', name: 'Two', color: '#654321' });
	await request('DELETE', '/focus/tiers/t2');
	await request('POST', '/focus/sessions', session('a', 't1', '2026-12-06', 1000));
	await request('PUT', '/focus/settings', { work_min: 40, short_min: 8, long_min: 20, long_every: 5, auto_start: true });
	const backup = await read<Backup>(request('GET', '/export'));
	expect(backup.focus!.tiers).toHaveLength(2);
	expect(backup.focus!.sessions).toHaveLength(1);

	const fresh = api();
	const preview = await read<Record<string, unknown>>(fresh.request('POST', '/import?dry_run=1', backup));
	expect(preview.focus_sessions).toBe(1);
	expect((await read<Backup>(fresh.request('GET', '/export'))).focus!.sessions).toEqual([]);
	expect((await fresh.request('POST', '/import', backup)).status).toBe(200);
	expect((await read<Backup>(fresh.request('GET', '/export'))).focus).toEqual(backup.focus);

	// Old backup without focus: current focus data is untouched
	const { focus: _f, ...old } = backup;
	await fresh.request('POST', '/focus/sessions', session('b', null, '2026-12-07', 60));
	const before = (await read<Backup>(fresh.request('GET', '/export'))).focus;
	const res = await read<Record<string, unknown>>(fresh.request('POST', '/import', old));
	expect(res.dry_run).toBe(false);
	expect((await read<Backup>(fresh.request('GET', '/export'))).focus).toEqual(before);
	expect(before!.sessions).toHaveLength(2);
	expect((await read<Record<string, unknown>>(fresh.request('POST', '/import?dry_run=1', old))).focus_sessions).toBeUndefined();

	// Invalid focus section rejects the whole import
	const broken = { ...backup, focus: { ...backup.focus, settings: { ...backup.focus!.settings, long_every: 99 } } };
	expect((await fresh.request('POST', '/import', broken)).status).toBe(400);
	expect((await read<Backup>(fresh.request('GET', '/export'))).focus).toEqual(before);
});
