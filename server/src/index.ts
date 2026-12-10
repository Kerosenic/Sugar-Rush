// Entry point: open the database and start the HTTP server
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { DB_PATH, HOST, PORT } from './config.ts';
import { openDb } from './db.ts';

const db = openDb(DB_PATH);
const app = createApp(db);

console.warn('[warn] Sugar Rush has no login: every API route is public. Bind to 127.0.0.1 or put an authenticating proxy in front.');

serve({ fetch: app.fetch, hostname: HOST, port: PORT }, (info) => {
	console.log(`[sugar-rush] listening on http://${info.address}:${info.port}  db=${DB_PATH}`);
});

const shutdown = () => {
	try {
		db.close();
	} catch {}
	process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
