import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.ts';
import { createApp } from '../src/app.ts';
import { FAVORITE_MAX } from '../src/favorites.ts';

function setup() {
	const db = openDb(':memory:');
	const app = createApp(db);
	const req = (method: string, path: string, data?: unknown) =>
		app.request('/api' + path, { method, headers: data === undefined ? {} : { 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
	const ids = async (): Promise<string[]> => ((await (await req('GET', '/favorites')).json()) as { favorites: { task_id: string }[] }).favorites.map((f) => f.task_id);
	return { db, req, ids };
}

describe('rainbow jar', () => {
	it('starts empty and remembers a completed main task idempotently', async () => {
		const { req, ids } = setup();
		expect(await ids()).toEqual([]);
		await req('POST', '/tasks', { id: 'a', title: 'A', status: 'done' });
		const r1 = await req('PUT', '/favorites/a');
		expect(r1.status).toBe(200);
		const first = ((await r1.json()) as { favorites: { added_at: string }[]; max: number });
		expect(first.max).toBe(FAVORITE_MAX);
		const again = ((await (await req('PUT', '/favorites/a')).json()) as { favorites: { added_at: string }[] });
		expect(again.favorites).toEqual(first.favorites);
	});

	it('rejects unfinished tasks, subtasks and missing tasks', async () => {
		const { req, ids } = setup();
		await req('POST', '/tasks', { id: 'todo', title: 'T' });
		await req('POST', '/tasks', { id: 'p', title: 'P', status: 'done' });
		await req('POST', '/tasks', { id: 'kid', title: 'K', parent_id: 'p', status: 'done' });
		expect((await req('PUT', '/favorites/todo')).status).toBe(400);
		expect((await req('PUT', '/favorites/kid')).status).toBe(400);
		expect((await req('PUT', '/favorites/nope')).status).toBe(404);
		expect(await ids()).toEqual([]);
	});

	it('leaves when the task is un-completed, deleted or nested; remove is idempotent', async () => {
		const { req, ids } = setup();
		for (const id of ['a', 'b', 'c', 'd', 'p']) {
			await req('POST', '/tasks', { id, title: id, status: 'done' });
			await req('PUT', '/favorites/' + id);
		}
		await req('PATCH', '/tasks/a', { status: 'todo' });
		await req('DELETE', '/tasks/b');
		await req('PATCH', '/tasks/c', { parent_id: 'p' });
		await req('PATCH', '/tasks/p', { title: 'Renamed' });
		expect((await req('DELETE', '/favorites/d')).status).toBe(200);
		expect((await req('DELETE', '/favorites/d')).status).toBe(200);
		expect(await ids()).toEqual(['p']);
	});

	it('keeps an explicit past added_at (Undo) and rejects a future one', async () => {
		const { req } = setup();
		await req('POST', '/tasks', { id: 'a', title: 'A', status: 'done' });
		expect((await req('PUT', '/favorites/a', { added_at: '2099-01-01T00:00:00.000Z' })).status).toBe(400);
		const r = (await (await req('PUT', '/favorites/a', { added_at: '2026-01-02T03:04:05.000Z' })).json()) as { favorites: { added_at: string }[] };
		expect(r.favorites[0]!.added_at).toBe('2026-01-02T03:04:05.000Z');
	});

	it('is capped', async () => {
		const { req } = setup();
		for (let i = 0; i <= FAVORITE_MAX; i++) await req('POST', '/tasks', { id: 't' + i, title: 'T' + i, status: 'done' });
		for (let i = 0; i < FAVORITE_MAX; i++) expect((await req('PUT', '/favorites/t' + i)).status).toBe(200);
		const full = await req('PUT', '/favorites/t' + FAVORITE_MAX);
		expect(full.status).toBe(409);
		expect(((await full.json()) as { error: { code: string } }).error.code).toBe('JAR_FULL');
	});

	it('round-trips through export/import; older backups keep the jar minus missing tasks', async () => {
		const { req, ids } = setup();
		await req('POST', '/tasks', { id: 'a', title: 'A', status: 'done' });
		await req('POST', '/tasks', { id: 'b', title: 'B', status: 'done' });
		await req('PUT', '/favorites/a');
		await req('PUT', '/favorites/b');
		const backup = (await (await req('GET', '/export')).json()) as Record<string, any>;
		expect(backup.favorites.map((f: { task_id: string }) => f.task_id)).toEqual(['a', 'b']);

		await req('DELETE', '/favorites/a');
		expect((await req('POST', '/import', backup)).status).toBe(200);
		expect(await ids()).toEqual(['a', 'b']);

		const { favorites: _f, ...old } = backup;
		old.tasks = old.tasks.filter((t: { id: string }) => t.id !== 'b');
		expect((await req('POST', '/import', old)).status).toBe(200);
		expect(await ids()).toEqual(['a']);
	});

	it('dry-run import leaves the jar untouched', async () => {
		const { req, ids } = setup();
		await req('POST', '/tasks', { id: 'a', title: 'A', status: 'done' });
		await req('PUT', '/favorites/a');
		const backup = (await (await req('GET', '/export')).json()) as Record<string, any>;
		backup.favorites = [];
		expect((await req('POST', '/import?dry_run=1', backup)).status).toBe(200);
		expect(await ids()).toEqual(['a']);
	});
});
