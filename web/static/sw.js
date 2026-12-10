// Sugar Rush service worker: caches only the app shell and static assets so the app opens offline; /api is never touched (data caching belongs to the frontend store)
const VERSION = 'candy-shell-__BUILD_ID__';

// Precache on install: the shell plus the build manifest (all route chunks), so offline page switches need no network fetch for JS
self.addEventListener('install', (e) => {
	e.waitUntil(
		(async () => {
			const res = await fetch(`/sw-manifest.json?v=${VERSION}`, { cache: 'no-store' });
			if (!res.ok) throw new Error('Cannot read the offline asset manifest');
			const manifest = await res.json();
			if (VERSION !== 'candy-shell-' + manifest.build || !Array.isArray(manifest.files)) throw new Error('Offline asset versions do not match');
			const c = await caches.open(VERSION);
			// Only activate a complete shell. Existing tabs can finish using the previous build.
			await c.addAll(manifest.files.map(path => new Request(path, { cache: 'reload' })));
		})()
	);
});

self.addEventListener('activate', (e) => {
	e.waitUntil(
		caches
			.keys()
			.then((ks) => Promise.all(ks.filter((k) => k !== VERSION && /^(candy-v\d+$|candy-shell-)/.test(k)).map((k) => caches.delete(k))))
			.then(() => self.clients.claim())
	);
});

self.addEventListener('fetch', (e) => {
	const req = e.request;
	if (req.method !== 'GET') return;
	const url = new URL(req.url);
	if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

	// Page navigation: network first, falling back to the cached shell when offline (the frontend takes over SPA routing)
	if (req.mode === 'navigate') {
		// Offline navigation must use HTML from the same build as the cached chunks.
		e.respondWith(fetch(req).catch(() => caches.open(VERSION).then(c => c.match('/index.html'))));
		return;
	}

	e.respondWith(caches.open(VERSION).then(async cache => (await cache.match(req)) || fetch(req)));
});
