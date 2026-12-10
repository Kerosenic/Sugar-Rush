import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.ts';
import { createApp } from '../src/app.ts';
import { applyChange, getTask, parseTitle, subtreeIds } from '../src/tasks.ts';
import { computeStats } from '../src/stats.ts';

const T = (s: number) => new Date(Date.UTC(2026, 11, 3, 0, 0, s)).toISOString();

describe('task tree sync', () => {
	it('inserts a new task and is idempotent on resubmit', () => {
		const db = openDb(':memory:');
		const ch = { id: 'a1', updated_at: T(1), fields: { title: 'Write PRD', tier: 1 } };
		expect(applyChange(db, ch)).toBe(true);
		expect(applyChange(db, ch)).toBe(false);
		expect(getTask(db, 'a1')?.title).toBe('Write PRD');
	});

	it('field-level latest wins without overwriting each other', () => {
		const db = openDb(':memory:');
		applyChange(db, { id: 'a1', updated_at: T(1), fields: { title: 'A', tier: 2 } });
		applyChange(db, { id: 'a1', updated_at: T(5), fields: { title: 'B' } });
		// An older device arrives late: its older title update is dropped, while its newer tier update applies
		applyChange(db, { id: 'a1', updated_at: T(3), fields: { title: 'C', tier: 3 } });
		const t = getTask(db, 'a1')!;
		expect(t.title).toBe('B');
		expect(t.tier).toBe(3);
	});

	it('source_ref is idempotent: no duplicate when it already exists', () => {
		const db = openDb(':memory:');
		applyChange(db, { id: 'a1', updated_at: T(1), fields: { title: 'Email todo', source_ref: 'msg-1' } });
		expect(applyChange(db, { id: 'a2', updated_at: T(2), fields: { title: 'Email todo', source_ref: 'msg-1' } })).toBe(false);
		expect(getTask(db, 'a2')).toBeUndefined();
	});

	it('rev increases monotonically and soft deletes are pulled by the delta', () => {
		const db = openDb(':memory:');
		applyChange(db, { id: 'a1', updated_at: T(1), fields: { title: 'A' } });
		const r1 = getTask(db, 'a1')!.rev;
		applyChange(db, { id: 'a1', updated_at: T(2), fields: { deleted_at: T(2) } });
		expect(getTask(db, 'a1')!.rev).toBeGreaterThan(r1);
	});

	it('subtree includes every descendant', () => {
		const db = openDb(':memory:');
		applyChange(db, { id: 'p', updated_at: T(1), fields: { title: 'P' } });
		applyChange(db, { id: 'c', updated_at: T(1), fields: { title: 'C', parent_id: 'p' } });
		applyChange(db, { id: 'g', updated_at: T(1), fields: { title: 'G', parent_id: 'c' } });
		expect(subtreeIds(db, 'p').sort()).toEqual(['c', 'g', 'p']);
	});

	it('validates the points override on create, update and sync', async () => {
		const app = createApp(openDb(':memory:'));
		const req = (method: string, path: string, data: unknown) =>
			app.request('/api' + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
		expect((await req('POST', '/tasks', { id: 'p1', title: 'P', points: 20 })).status).toBe(201);
		for (const points of [100001, -1, 1.5, '5']) {
			expect((await req('POST', '/tasks', { title: 'Bad', points })).status).toBe(400);
			expect((await req('PATCH', '/tasks/p1', { points })).status).toBe(400);
			expect((await req('POST', '/sync', { changes: [{ id: 'p1', updated_at: T(9), fields: { points } }] })).status).toBe(400);
		}
		const ok = await req('PATCH', '/tasks/p1', { points: 100000 });
		expect((await ok.json() as { points: number }).points).toBe(100000);
		expect((await (await req('PATCH', '/tasks/p1', { points: null })).json() as { points: null }).points).toBeNull();
	});

	it('recognizes and strips the tier prefix in a title', () => {
		expect(parseTitle('T2 Review chemistry')).toEqual({ tier: 2, title: 'Review chemistry' });
		expect(parseTitle('Buy milk')).toEqual({ tier: null, title: 'Buy milk' });
	});
});

describe('candy jar stats', () => {
	it('counts today, streak and tier by completion time', () => {
		const db = openDb(':memory:');
		const now = new Date('2026-12-03T06:00:00Z');
		const done = (id: string, at: string, tier: number) => applyChange(db, { id, updated_at: at, fields: { title: id, status: 'done', completed_at: at, tier } });
		done('x', '2026-12-03T01:00:00Z', 1);
		done('y', '2026-12-02T01:00:00Z', 2);
		done('z', '2026-12-01T01:00:00Z', 2);
		const s = computeStats(db, now);
		expect(s.today_done).toBe(1);
		expect(s.streak).toBe(3);
		expect(s.by_tier['2']).toBe(2);
		expect(s.candies).toHaveLength(3);
	});

	it('sentinel completion times (imported historical tasks) count in totals only, not today/heatmap/streak/timeline', () => {
		const db = openDb(':memory:');
		const now = new Date('2026-12-03T06:00:00Z');
		const old = '1970-01-01T00:00:00.000Z';
		applyChange(db, { id: 'h1', updated_at: old, fields: { title: 'h1', status: 'done', completed_at: old, tier: 1 } });
		applyChange(db, { id: 'h2', updated_at: old, fields: { title: 'h2', status: 'done', completed_at: old, tier: 2 } });
		const s = computeStats(db, now);
		expect(s.total).toBe(2);
		expect(s.candies).toHaveLength(2);
		expect(s.by_tier['1']).toBe(1);
		expect(s.today_done).toBe(0);
		expect(s.week_done).toBe(0);
		expect(s.streak).toBe(0);
		expect(Object.keys(s.heat)).toHaveLength(0);
		expect(s.timeline).toHaveLength(0);
	});
});
