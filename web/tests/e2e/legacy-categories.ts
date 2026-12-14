import type { APIRequestContext } from '@playwright/test';

// The original journal built-ins ("Mind / Growth", "Body / Enjoyment", ...) were removed in time schema v8.
// Journal tests built around them recreate the two they use as custom categories with the same names and common
// events, the way a user would in Settings → Time categories. Safe to call repeatedly: an existing one is reused.
const WANTED = {
	growth: { name: 'Mind / Growth', color: '#4A90E2', titles: ['Reading', 'Coding', 'Class', 'Study'] },
	body: { name: 'Body / Enjoyment', color: '#E86A58', titles: ['Exercise', 'Walk', 'Movie'] }
};
export type TestCategories = Record<keyof typeof WANTED, string>;

export async function journalCategories(request: APIRequestContext): Promise<TestCategories> {
	const config = await (await request.get('/api/time/config')).json() as { categories: { id: string; name: string; builtin: boolean; archived: boolean; tier?: number }[] };
	const ids = {} as TestCategories;
	for (const [key, want] of Object.entries(WANTED) as [keyof typeof WANTED, typeof WANTED.growth][]) {
		const found = config.categories.find((c) => c.name === want.name && !c.builtin && c.tier === undefined);
		const res = found
			? found.archived ? await request.put('/api/time/categories/' + found.id, { data: { ...want, archived: false } }) : null
			: await request.post('/api/time/categories', { data: want });
		if (res && !res.ok()) throw new Error(`category ${want.name}: ${res.status()} ${await res.text()}`);
		ids[key] = found?.id ?? (await res!.json() as { id: string }).id;
	}
	return ids;
}
