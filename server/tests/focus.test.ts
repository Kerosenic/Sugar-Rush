import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import type { exportFocus, stats } from '../src/focus/model.ts';
import type { Entry } from '../src/time/model.ts';

type Stats = ReturnType<typeof stats>;
type Backup = { version: number; tasks: unknown[]; focus?: ReturnType<typeof exportFocus> } & Record<string, unknown>;
async function read<T>(response: Promise<Response> | Response): Promise<T> {
	const res = await response;
	expect(res.ok).toBe(true);
	return await res.json() as T;
}
function api(db = openDb(':memory:')) {
	const app = createApp(db);
	const request = (method: string, path: string, data?: unknown) =>
		app.request('/api' + path, { method, headers: { 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
	return { db, app, request };
}
const session = (id: string, tier_id: number | null, date: string, duration_sec: number, kind = 'focus', extra: object = {}) =>
	({ id, tier_id, kind, date, start_min: 600, duration_sec, ...extra });
const journal = async (request: ReturnType<typeof api>['request'], date: string) =>
	await read<Entry[]>(request('GET', `/time/entries?from=${date}&to=${date}`));

it('settings: durations plus a break tier that defaults to the BREAK task tier', async () => {
	const { request } = api();
	const config = await read<{ settings: Record<string, unknown> }>(request('GET', '/focus/config'));
	expect(config.settings).toEqual({ work_min: 25, short_min: 5, long_min: 15, long_every: 4, auto_start: false, break_tier: 1 });
	const s = { work_min: 50, short_min: 10, long_min: 30, long_every: 3, auto_start: true, break_tier: 3 };
	expect(await read(request('PUT', '/focus/settings', s))).toEqual(s);
	// Omitting break_tier keeps the current choice; null picks none
	expect(await read(request('PUT', '/focus/settings', { ...s, break_tier: undefined }))).toEqual(s);
	expect(await read(request('PUT', '/focus/settings', { ...s, break_tier: null }))).toMatchObject({ break_tier: null });
	expect((await request('PUT', '/focus/settings', { ...s, break_tier: 99 })).status).toBe(400);
	expect((await request('PUT', '/focus/settings', { ...s, long_every: 1 })).status).toBe(400);
	expect((await request('PUT', '/focus/settings', { ...s, work_min: 181 })).status).toBe(400);
	// Timer-only tiers are gone
	expect((await request('POST', '/focus/tiers', { name: 'x', color: '#000000' })).status).toBe(404);
});

it('session POST is idempotent, takes the task tier, and logs to the journal', async () => {
	const { db, request } = api();
	const first = await request('POST', '/focus/sessions', session('s1', 2, '2026-12-07', 1500));
	expect(first.status).toBe(201);
	const again = await request('POST', '/focus/sessions', session('s1', 2, '2026-12-07', 999));
	expect(again.status).toBe(200);
	expect((await again.json() as { duration_sec: number }).duration_sec).toBe(1500);
	expect(db.prepare('SELECT COUNT(*) AS n FROM focus_session').get()!.n).toBe(1);
	let entries = await journal(request, '2026-12-07');
	expect(entries).toHaveLength(1);
	expect(entries[0]).toMatchObject({ start_min: 600, duration_min: 25, category_id: 'tier-2', title: 'ACADEMICS/WORK', task_id: null, source_ref: 'focus:s1:0' });

	// A picked task wins over the sent tier, and gives the title
	await read(request('POST', '/tasks', { id: 'task-1', title: 'Sculpt the bust', tier: 4 }));
	const tag = await read<{ id: string }>(request('POST', '/time/tags', { name: '3D modeling', description: '' }));
	const s2 = await read<{ tier_id: number }>(request('POST', '/focus/sessions', session('s2', 2, '2026-12-08', 3600, 'stopwatch', { task_id: 'task-1', tags: [tag.id, 'gone-tag'] })));
	expect(s2.tier_id).toBe(4);
	entries = await journal(request, '2026-12-08');
	expect(entries[0]).toMatchObject({ category_id: 'tier-4', title: 'Sculpt the bust', task_id: 'task-1', tags: [tag.id], duration_min: 60 });

	// No tier and no task: Untiered, titled by the mode; an unknown tier (deleted while offline) is untiered too
	await read(request('POST', '/focus/sessions', session('s3', 99, '2026-12-09', 600, 'stopwatch')));
	expect((await journal(request, '2026-12-09'))[0]).toMatchObject({ category_id: 'untiered', title: 'Stopwatch' });

	expect((await request('POST', '/focus/sessions', session('s4', null, '2026-12-07', 0))).status).toBe(400);
	expect((await request('POST', '/focus/sessions', { ...session('s5', null, '2026-12-07', 60), start_min: 1440 })).status).toBe(400);
	expect((await request('POST', '/focus/sessions', session('s6', null, '2026-12-07', 60, 'nap'))).status).toBe(400);
});

it('journal logging fills only the empty minutes, across midnight', async () => {
	const { request } = api();
	const day = '2026-12-07';
	await read(request('POST', '/time/entries', { date: day, start_min: 610, duration_min: 10, title: 'Call', category_id: 'maintenance' }));
	await read(request('POST', '/focus/sessions', session('s1', 2, day, 30 * 60)));
	const entries = (await journal(request, day)).map((e) => [e.start_min, e.duration_min, e.title]);
	expect(entries).toEqual([[600, 10, 'ACADEMICS/WORK'], [610, 10, 'Call'], [620, 10, 'ACADEMICS/WORK']]);
	// A run whose span is already logged still records the session (no entries added)
	expect((await request('POST', '/focus/sessions', session('s2', 2, day, 60, 'focus', { start_min: 612 }))).status).toBe(201);
	expect(await journal(request, day)).toHaveLength(3);
	// 23:30 + 60 minutes: half on each day
	await read(request('POST', '/focus/sessions', session('s3', 3, day, 3600, 'focus', { start_min: 1410 })));
	expect((await journal(request, day)).at(-1)).toMatchObject({ start_min: 1410, duration_min: 30 });
	expect((await journal(request, '2026-12-08'))[0]).toMatchObject({ start_min: 0, duration_min: 30, category_id: 'tier-3' });
});

it('breaks are logged under the break tier but earn nothing and stay out of stats', async () => {
	const { db, request } = api();
	db.exec('UPDATE game_settings SET enabled=1');
	await read(request('POST', '/focus/sessions', session('b1', 5, '2026-12-07', 300, 'break', { task_id: 'x', tags: ['y'] })));
	expect((await journal(request, '2026-12-07'))[0]).toMatchObject({ category_id: 'tier-1', title: 'BREAK', task_id: null, tags: [] });
	const s = await read<Stats>(request('GET', '/focus/stats?date=2026-12-07'));
	expect(s.tiers.every((t) => t.total_sec === 0) && s.untiered.total_sec === 0).toBe(true);
	expect(db.prepare('SELECT COUNT(*) AS n FROM game_event').get()!.n).toBe(0);
	// No break tier set: Untiered
	const cfg = await read<{ settings: object }>(request('GET', '/focus/config'));
	await read(request('PUT', '/focus/settings', { ...cfg.settings, break_tier: null }));
	await read(request('POST', '/focus/sessions', session('b2', null, '2026-12-08', 300, 'break')));
	expect((await journal(request, '2026-12-08'))[0]).toMatchObject({ category_id: 'untiered', title: 'Break' });
});

it('stats split per task tier and Monday..Sunday week, with crafts from journal tags', async () => {
	const { request } = api();
	const tag = await read<{ id: string }>(request('POST', '/time/tags', { name: 'Art', description: '' }));
	// 2026-12-07 is a Monday; 2026-12-06 is the Sunday before it
	await request('POST', '/focus/sessions', session('a', 2, '2026-12-06', 1200));
	await request('POST', '/focus/sessions', session('b', 2, '2026-12-07', 240, 'focus', { tags: [tag.id] }));
	await request('POST', '/focus/sessions', session('c', 2, '2026-12-09', 60, 'stopwatch'));
	await request('POST', '/focus/sessions', session('f', null, '2026-12-09', 90, 'focus', { start_min: 900 }));
	// Hand-logged time with the tag counts toward the craft too
	await read(request('POST', '/time/entries', { date: '2026-12-09', start_min: 60, duration_min: 30, title: 'Sketch', category_id: 'maintenance' }));
	const [sketch] = await journal(request, '2026-12-09');
	await read(request('PATCH', '/time/entries/' + sketch.id, { tags: [tag.id] }));
	const s = await read<Stats>(request('GET', '/focus/stats?date=2026-12-09'));
	expect(s.week_start).toBe('2026-12-07');
	expect(s.tiers.map((t) => t.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
	expect(s.tiers[1]).toMatchObject({ today_sec: 60, week_sec: 300, total_sec: 1500, week_days: [240, 0, 60, 0, 0, 0, 0] });
	expect(s.untiered).toEqual({ today_sec: 90, week_sec: 90, total_sec: 90, week_days: [0, 0, 90, 0, 0, 0, 0] });
	expect(s.crafts).toEqual([{ id: tag.id, name: 'Art', today_sec: 1800, week_sec: 2040, total_sec: 2040, week_days: [240, 0, 1800, 0, 0, 0, 0] }]);
	expect((await request('GET', '/focus/stats?date=2026-02-30')).status).toBe(400);
});

it('deleting a task tier keeps its time under a legacy tier and an archived category', async () => {
	const { request } = api();
	await request('POST', '/focus/sessions', session('a', 7, '2026-12-07', 1200));
	expect((await request('DELETE', '/taxonomy/tiers/7')).status).toBe(200);
	const s = await read<Stats>(request('GET', '/focus/stats?date=2026-12-07'));
	expect(s.tiers.map((t) => t.id)).not.toContain(7);
	expect(s.legacy).toEqual([expect.objectContaining({ name: 'OTHER', today_sec: 1200 })]);
	const [entry] = await journal(request, '2026-12-07');
	const cats = (await read<{ categories: { id: string; name: string; archived: boolean }[] }>(request('GET', '/time/config'))).categories;
	expect(cats.find((c) => c.id === entry.category_id)).toMatchObject({ name: 'OTHER', archived: true });
	expect(cats.some((c) => c.id === 'tier-7')).toBe(false);
	// Deleting the break tier clears the setting
	await request('DELETE', '/taxonomy/tiers/1');
	expect((await read<{ settings: { break_tier: number | null } }>(request('GET', '/focus/config'))).settings.break_tier).toBeNull();
});

it('migrates v1 sessions to legacy tiers', () => {
	const dir = mkdtempSync(join(tmpdir(), 'candy-focus-'));
	try {
		const path = join(dir, 'db.sqlite');
		openDb(path).close();
		const raw = new DatabaseSync(path);
		raw.exec(`
			DROP TABLE focus_session; ALTER TABLE focus_settings DROP COLUMN break_tier;
			CREATE TABLE focus_session (
				id TEXT PRIMARY KEY, tier_id TEXT NULL, kind TEXT NOT NULL CHECK(kind IN ('focus','stopwatch')),
				date TEXT NOT NULL, start_min INTEGER NOT NULL, duration_sec INTEGER NOT NULL, created_at TEXT NOT NULL
			);
			INSERT INTO focus_tier VALUES('deep','Deep work','#123456',1,NULL,'2026-01-01T00:00:00.000Z');
			INSERT INTO focus_session VALUES('a','deep','focus','2026-12-07',600,1200,'2026-12-07T10:20:00.000Z');
			INSERT INTO focus_session VALUES('b',NULL,'stopwatch','2026-12-07',700,60,'2026-12-07T11:41:00.000Z');
			UPDATE meta SET value=1 WHERE key='focus_schema';
		`);
		raw.close();
		const db = openDb(path);
		expect(db.prepare("SELECT value FROM meta WHERE key='focus_schema'").get()!.value).toBe(2);
		expect(db.prepare("SELECT tier_id, legacy_tier_id, tags FROM focus_session WHERE id='a'").get()).toEqual({ tier_id: null, legacy_tier_id: 'deep', tags: '[]' });
		expect(db.prepare('SELECT break_tier FROM focus_settings').get()!.break_tier).toBe(1);
		db.close();
	} finally { rmSync(dir, { recursive: true, force: true }); }
});

it('backup round-trips focus data; old-format backups and backups without focus still import', async () => {
	const { request } = api();
	await request('POST', '/focus/sessions', session('a', 2, '2026-12-06', 1000));
	await request('PUT', '/focus/settings', { work_min: 40, short_min: 8, long_min: 20, long_every: 5, auto_start: true, break_tier: 3 });
	const backup = await read<Backup>(request('GET', '/export'));
	expect(backup.focus!.sessions).toHaveLength(1);

	const fresh = api();
	const preview = await read<Record<string, unknown>>(fresh.request('POST', '/import?dry_run=1', backup));
	expect(preview.focus_sessions).toBe(1);
	expect((await fresh.request('POST', '/import', backup)).status).toBe(200);
	expect((await read<Backup>(fresh.request('GET', '/export'))).focus).toEqual(backup.focus);

	// A pre-v2 backup: string timer-tier ids become legacy tiers, and no break tier is set
	const old = {
		...backup,
		focus: {
			tiers: [{ id: 'deep', name: 'Deep', color: '#123456', sort: 1, deleted_at: null, updated_at: '2026-01-01T00:00:00.000Z' }],
			sessions: [{ id: 'z', tier_id: 'deep', kind: 'focus', date: '2026-12-07', start_min: 600, duration_sec: 600, created_at: '2026-12-07T10:10:00.000Z' }],
			settings: { work_min: 25, short_min: 5, long_min: 15, long_every: 4, auto_start: false }
		}
	};
	expect((await fresh.request('POST', '/import', old)).status).toBe(200);
	const s = await read<Stats>(fresh.request('GET', '/focus/stats?date=2026-12-07'));
	expect(s.legacy).toEqual([expect.objectContaining({ id: 'deep', today_sec: 600 })]);

	// Without focus: current focus data is untouched
	const { focus: _f, ...noFocus } = backup;
	const before = (await read<Backup>(fresh.request('GET', '/export'))).focus;
	await read(fresh.request('POST', '/import', noFocus));
	expect((await read<Backup>(fresh.request('GET', '/export'))).focus).toEqual(before);

	const broken = { ...backup, focus: { ...backup.focus, settings: { ...backup.focus!.settings, long_every: 99 } } };
	expect((await fresh.request('POST', '/import', broken)).status).toBe(400);
});
