import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.ts';
import { createApp } from '../src/app.ts';

const app = () => createApp(openDb(':memory:'));

describe('no login', () => {
	it('serves API routes without a session or token', async () => {
		const a = app();
		const res = await a.request('/api/sync?since=0');
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ rev: 0, tasks: [] });
	});

	it('has no login, logout or session endpoints', async () => {
		const a = app();
		for (const [method, path] of [
			['POST', '/api/auth/login'],
			['POST', '/api/auth/logout'],
			['GET', '/api/auth/me'],
			['GET', '/api/auth/status']
		] as const) {
			expect((await a.request(path, { method })).status).toBe(404);
		}
	});

	it('still rejects a cross-site write', async () => {
		const res = await app().request('/api/import', {
			method: 'POST',
			headers: { 'content-type': 'application/json', origin: 'https://evil.example', host: 'localhost' },
			body: '{}'
		});
		expect(res.status).toBe(403);
		const body = (await res.json()) as { error: { code: string } };
		expect(body.error.code).toBe('CSRF');
	});
});
