import type { APIRequestContext } from '@playwright/test';

// The six original journal categories are archived by default since task tiers became categories (time schema v6).
// Journal tests built around them ("Mind / Growth", "Body / Enjoyment" and their common events) restore them first,
// the same way Settings → Time categories → "Restore deleted built-in categories" does.
const OLD = ['growth', 'connection', 'body', 'together', 'social', 'creative'];

export async function restoreOldCategories(request: APIRequestContext) {
	const config = await (await request.get('/api/time/config')).json() as { categories: { id: string; name: string; color: string; bucket: string; titles: string[]; archived: boolean }[] };
	for (const c of config.categories) {
		if (!OLD.includes(c.id) || !c.archived) continue;
		const res = await request.put('/api/time/categories/' + c.id, { data: { name: c.name, color: c.color, bucket: c.bucket, titles: c.titles, archived: false } });
		if (!res.ok()) throw new Error(`restore ${c.id}: ${res.status()} ${await res.text()}`);
	}
}
