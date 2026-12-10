// Generate the Service Worker precache manifest after a build: lists every route chunk and icon,
// so switching to any page offline needs no network fetch for JS.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../build', import.meta.url));
const FIXED = new Set([
	'/index.html',
	'/manifest.webmanifest',
	'/manifest-dark.webmanifest',
	'/icon.svg',
	'/icon-192.png',
	'/icon-180.png',
	'/icon-32.png',
	'/icon-512.png',
	'/robots.txt',
	'/theme-init.js'
]);

const files = [];
async function walk(dir) {
	for (const e of await readdir(dir, { withFileTypes: true })) {
		const p = join(dir, e.name);
		if (e.isDirectory()) {
			await walk(p);
			continue;
		}
		const rel = '/' + relative(root, p).split('\\').join('/');
		if (rel.startsWith('/_app/immutable/') || FIXED.has(rel)) files.push(rel);
	}
}

await walk(root);
files.sort();
// Updating a route chunk must also trigger a worker update for offline clients.
const worker = await readFile(new URL('../static/sw.js', import.meta.url), 'utf8');
const hash = createHash('sha256').update(worker);
for (const file of files) hash.update(file).update(await readFile(join(root, file)));
const version = hash.digest('hex').slice(0, 16);
await writeFile(join(root, 'sw.js'), worker.replace('__BUILD_ID__', version));
await writeFile(join(root, 'sw-manifest.json'), JSON.stringify({ build: version, files }));
console.log(`[sw] precache manifest: ${files.length} files`);
