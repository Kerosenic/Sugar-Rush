import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import { dayOf, streakFrom } from '../src/stats.ts';

type Stats = { today: string; total: number; today_done: number; week_done: number; streak: number; heat: Record<string, number>; timeline: { id: string }[] };
type Ev = { id: string; kind: string; points_milli: number; ref: string | null; title: string | null };

async function read<T>(response: Promise<Response> | Response): Promise<T> {
	const res = await response;
	expect(res.ok).toBe(true);
	return await res.json() as T;
}

const D = '2026-12-10';
/** Noon on day D in the business timezone, whatever TZ_APP is (it is at most 14 h from UTC) */
const doneOn = (day: string) => {
	for (let h = 0; h < 24; h++) {
		const iso = `${day}T${String(h).padStart(2, '0')}:00:00.000Z`;
		if (dayOf(iso) === day) return iso;
	}
	throw new Error('no instant on ' + day);
};

function api() {
	const db = openDb(':memory:'), app = createApp(db);
	const request = (method: string, path: string, data?: unknown) =>
		app.request('/api' + path, { method, headers: { 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
	let clock = 0;
	const at = () => new Date(Date.UTC(2026, 11, 10, 0, 0, ++clock)).toISOString();
	const change = (id: string, fields: Record<string, unknown>) => read(request('POST', '/sync', { since: 0, changes: [{ id, updated_at: at(), fields }] }));
	const off = (day: string) => read<{ days: string[] }>(request('PUT', '/offline-days/' + day));
	const on = (day: string) => read<{ days: string[] }>(request('DELETE', '/offline-days/' + day));
	const balance = async () => (await read<{ balance_milli: number }>(request('GET', '/game'))).balance_milli;
	const awards = async () => (await read<{ awards: Record<string, number> }>(request('GET', '/game'))).awards;
	const events = async () => (await read<{ events: Ev[] }>(request('GET', '/game/events?limit=100'))).events;
	const enable = async () => {
		const cur = (await read<{ settings: Record<string, unknown> }>(request('GET', '/game'))).settings;
		await read(request('PUT', '/game/settings', { ...cur, enabled: true, updated_at: at() }));
	};
	return { db, request, change, off, on, balance, awards, events, enable };
}

describe('offline days API', () => {
	it('PUT and DELETE are idempotent, sorted, and validate the date; past and future days are allowed', async () => {
		const { request, off, on } = api();
		expect(await read(request('GET', '/offline-days'))).toEqual({ days: [] });
		await off('2030-01-01');
		await off(D);
		expect(await off(D)).toEqual({ days: [D, '2030-01-01'] });
		expect(await on(D)).toEqual({ days: ['2030-01-01'] });
		expect(await on(D)).toEqual({ days: ['2030-01-01'] });
		expect((await request('PUT', '/offline-days/2026-02-30')).status).toBe(400);
		expect((await request('DELETE', '/offline-days/yesterday')).status).toBe(400);
	});
});

describe('stats', () => {
	it('an offline day is left out of /stats and the streak passes over it', async () => {
		const { request, change, off, on } = api();
		const today = (await read<Stats>(request('GET', '/stats'))).today;
		const day = (n: number) => { const d = new Date(today + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
		await change('t0', { title: 'Today', status: 'done', completed_at: doneOn(today) });
		await change('t2', { title: 'Two days ago', status: 'done', completed_at: doneOn(day(-2)) });
		await change('t3', { title: 'Three days ago', status: 'done', completed_at: doneOn(day(-3)) });
		// Yesterday has nothing: the streak breaks there
		expect((await read<Stats>(request('GET', '/stats'))).streak).toBe(1);
		// Calling yesterday offline skips it: today + 2 + 3 days ago
		await off(day(-1));
		expect((await read<Stats>(request('GET', '/stats'))).streak).toBe(3);
		// Today offline: its completion is gone everywhere, and the streak still counts the days before it
		await off(today);
		const s = await read<Stats>(request('GET', '/stats'));
		expect(s).toMatchObject({ today_done: 0, total: 2, streak: 2 });
		expect(s.heat[today]).toBeUndefined();
		expect(s.timeline.map((t) => t.id)).toEqual(['t2', 't3']);
		await on(today);
		expect(await read<Stats>(request('GET', '/stats'))).toMatchObject({ today_done: 1, total: 3, streak: 3 });
	});

	it('streakFrom: offline days neither add nor break', () => {
		const heat = { '2026-12-10': 1, '2026-12-08': 2 };
		expect(streakFrom(heat, '2026-12-10', new Set())).toBe(1);
		expect(streakFrom(heat, '2026-12-10', new Set(['2026-12-09']))).toBe(2);
		// Nothing today yet: start from yesterday
		expect(streakFrom(heat, '2026-12-11', new Set(['2026-12-09']))).toBe(2);
		expect(streakFrom({}, '2026-12-11', new Set(['2026-12-10', '2026-12-11']))).toBe(0);
	});

	it('journal review stats and focus stats skip offline days', async () => {
		const { request, off } = api();
		const entry = (date: string, start_min: number) => ({ date, start_min, duration_min: 60, title: 'Reading', category_id: 'untiered', happiness: 7 });
		await read(request('POST', '/time/entries', [entry(D, 480), entry('2026-12-09', 480)]));
		await read(request('POST', '/focus/sessions', { id: 'f1', tier_id: null, kind: 'focus', date: D, start_min: 600, duration_sec: 1500 }));
		const summary = () => read<{ total_min: number; points: unknown[] }>(request('GET', `/time/stats?from=2026-12-09&to=${D}`));
		const focus = () => read<{ untiered: { total_sec: number; today_sec: number } }>(request('GET', '/focus/stats?date=' + D));
		// The focus session also logs a 25 min journal entry
		expect((await summary()).total_min).toBe(145);
		expect((await focus()).untiered).toMatchObject({ total_sec: 1500, today_sec: 1500 });
		await off(D);
		expect((await summary()).total_min).toBe(60);
		expect((await focus()).untiered).toMatchObject({ total_sec: 0, today_sec: 0 });
	});
});

describe('game points', () => {
	it('calling a day offline takes its task and work points back; online gives exactly them back', async () => {
		const { request, change, off, on, balance, awards, events, enable } = api();
		await enable();
		await change('a', { title: 'A', status: 'done', completed_at: doneOn(D) });
		await change('b', { title: 'B', status: 'done', completed_at: doneOn('2026-12-09') });
		await read(request('POST', '/focus/sessions', { id: 'f1', tier_id: null, kind: 'focus', date: D, start_min: 600, duration_sec: 1500 }));
		expect(await balance()).toBe(25000);
		await off(D);
		expect(await balance()).toBe(10000);
		expect(Object.keys(await awards())).toEqual(['b']);
		expect((await events()).filter((e) => e.kind === 'offline').map((e) => [e.ref, e.points_milli, e.title])).toEqual(
			expect.arrayContaining([['a', -10000, 'A'], ['f1', -5000, null]]));
		// Toggling again is a no-op
		await off(D);
		expect(await balance()).toBe(10000);
		await on(D);
		expect(await balance()).toBe(25000);
		expect(await awards()).toEqual({ a: 10000, b: 10000 });
		// A second round trip still balances out
		await off(D);
		await on(D);
		expect(await balance()).toBe(25000);
		// Unchecking a task after it was paid back by 'online' takes back exactly that
		await change('a', { status: 'todo' });
		expect(await balance()).toBe(15000);
	});

	it('work done on an offline day earns nothing until the day is back; un-done tasks are dropped', async () => {
		const { request, change, off, on, balance, enable } = api();
		await enable();
		await off(D);
		await change('a', { title: 'A', status: 'done', completed_at: doneOn(D) });
		await change('c', { title: 'C', status: 'done', completed_at: doneOn(D) });
		await read(request('POST', '/focus/sessions', { id: 'f1', tier_id: null, kind: 'focus', date: D, start_min: 600, duration_sec: 1500 }));
		expect(await balance()).toBe(0);
		await change('c', { status: 'todo' });
		await on(D);
		expect(await balance()).toBe(15000);
	});

	it('a points reset forgets held points', async () => {
		const { request, change, off, on, balance, enable } = api();
		await enable();
		await change('a', { title: 'A', status: 'done', completed_at: doneOn(D) });
		await read(request('POST', '/focus/sessions', { id: 'f1', tier_id: null, kind: 'focus', date: D, start_min: 600, duration_sec: 1500 }));
		await off(D);
		await read(request('POST', '/game/reset', { target: 'points' }));
		await on(D);
		expect(await balance()).toBe(0);
		// The session's work points were reset away, so switching off again takes nothing
		await off(D);
		expect(await balance()).toBe(0);
	});
});

describe('backup', () => {
	it('round-trips offline days and held points; older backups keep the current days', async () => {
		const { request, change, off, enable } = api();
		await enable();
		await change('a', { title: 'A', status: 'done', completed_at: doneOn(D) });
		await off(D);
		const backup = await read<Record<string, unknown>>(request('GET', '/export'));
		expect(backup.offline_days).toEqual([D]);
		const fresh = api();
		await fresh.off('2026-01-01');
		const { offline_days: _, ...older } = backup;
		expect((await fresh.request('POST', '/import', older)).status).toBe(200);
		expect(await read(fresh.request('GET', '/offline-days'))).toEqual({ days: ['2026-01-01'] });
		expect((await fresh.request('POST', '/import', backup)).status).toBe(200);
		expect(await read(fresh.request('GET', '/offline-days'))).toEqual({ days: [D] });
		expect(await fresh.balance()).toBe(0);
		await fresh.on(D);
		expect(await fresh.balance()).toBe(10000);
	});
});
