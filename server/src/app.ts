// App assembly: middleware, CSRF, API routes, static hosting (SPA)
import { Hono } from 'hono';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { serveStatic } from '@hono/node-server/serve-static';
import { bodyLimit } from 'hono/body-limit';
import { PUBLIC_DIR } from './config.ts';
import { errorResponse } from './lib/errors.ts';
import { routes } from './routes.ts';
import { timeRoutes } from './time/routes.ts';
import { focusRoutes } from './focus/routes.ts';
import { gameRoutes } from './game/routes.ts';
import { favoriteRoutes } from './favorites.ts';
import { offlineRoutes } from './offline.ts';

const CSP = [
	"default-src 'self'",
	"script-src 'self'",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data: blob:",
	"font-src 'self'",
	"connect-src 'self'",
	"base-uri 'none'",
	"form-action 'self'",
	"frame-ancestors 'none'"
].join('; ');

export function createApp(db: DatabaseSync) {
	const app = new Hono();

	app.onError((err, c) => errorResponse(c, err));

	app.use('*', async (c, next) => {
		await next();
		c.header('X-Content-Type-Options', 'nosniff');
		c.header('Referrer-Policy', 'same-origin');
		c.header('X-Frame-Options', 'DENY');
		if ((c.req.header('x-forwarded-proto') ?? new URL(c.req.url).protocol.replace(':', '')) === 'https') {
			c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
		}
		// The CSP for pages (HTML) is handled by the meta tag SvelteKit generates (including inline-script hashes);
		// here we only add one to API responses, to avoid the two policies intersecting
		if (c.req.path.startsWith('/api/')) {
			c.header('Content-Security-Policy', CSP);
			c.header('Cache-Control', 'no-store');
		}
	});

	// A full backup can exceed the normal API request body limit.
	const tooLarge = (c: any) => c.json({ error: { code: 'TOO_LARGE', message: 'Request body too large' } }, 413);
	const apiLimit = bodyLimit({ maxSize: 1024 * 1024, onError: tooLarge });
	const backupLimit = bodyLimit({ maxSize: 64 * 1024 * 1024, onError: tooLarge });
	app.use('/api/*', (c,next) => (c.req.path === '/api/import' ? backupLimit : apiLimit)(c,next));

	// CSRF: same-origin check (when Origin is present it must match the request Host)
	app.use('/api/*', async (c, next) => {
		if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method)) {
			const origin = c.req.header('origin');
			if (origin) {
				const host = c.req.header('host');
				const proto = c.req.header('x-forwarded-proto') ?? new URL(c.req.url).protocol.replace(':', '');
				let ok = false;
				try {
					const u = new URL(origin);
					ok = u.host === host && u.protocol === `${proto}:`;
				} catch {
					ok = false;
				}
				if (!ok) return c.json({ error: { code: 'CSRF', message: 'Cross-site request rejected' } }, 403);
			}
		}
		await next();
	});

	app.get('/api/health', (c) => c.json({ ok: true, time: new Date().toISOString() }));

	app.route('/api', routes(db));
	app.route('/api/time', timeRoutes(db));
	app.route('/api/focus', focusRoutes(db));
	app.route('/api/game', gameRoutes(db));
	app.route('/api/favorites', favoriteRoutes(db));
	app.route('/api/offline-days', offlineRoutes(db));
	// Unmatched API paths return a JSON 404 instead of falling through to static hosting and returning index.html
	app.all('/api/*', (c) => c.json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found' } }, 404));

	// -- Static assets (frontend build output); unmatched paths fall back to index.html
	const root = resolve(PUBLIC_DIR);
	if (existsSync(join(root, 'index.html'))) {
		app.use('*', async (c, next) => {
			await next();
			if (c.res.status === 200 && c.req.path.startsWith('/_app/immutable/')) c.header('Cache-Control', 'public, max-age=31536000, immutable');
			else if (c.req.path === '/sw.js' || c.req.path === '/sw-manifest.json') c.header('Cache-Control', 'no-store');
			else if (c.res.headers.get('content-type')?.includes('text/html')) c.header('Cache-Control', 'no-cache');
		});
		app.use('*', serveStatic({ root }));
		app.get('/_app/*', (c) => c.notFound());
		app.get('*', serveStatic({ root, path: 'index.html' }));
	} else {
		app.get('/', (c) => c.text('Frontend not built: run pnpm --dir web build first, or point CANDY_PUBLIC at the build directory.'));
	}

	return app;
}
