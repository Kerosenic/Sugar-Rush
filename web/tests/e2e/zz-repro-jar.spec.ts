import { expect, test } from '@playwright/test';

for (const seed of [150]) test(`parent candy shows up (seed ${seed})`, async ({ page }) => {
	test.setTimeout(60000);
	await page.goto('/');
	await expect(page.getByTestId('quick-add')).toBeVisible();
	const now = Date.now();
	const changes: any[] = [];
	for (let i = 0; i < seed; i++) {
		const ts = new Date(now - 86400_000 - i * 60_000).toISOString();
		changes.push({ id: 'seed' + i, updated_at: ts, fields: { title: 'old ' + i, status: 'done', tier: 1, completed_at: ts, created_at: ts, pos: i } });
	}
	const ts = new Date(now - 1000).toISOString();
	changes.push({ id: 'P1', updated_at: ts, fields: { title: 'candy - make my own + add the time economy system', status: 'todo', tier: 4, created_at: ts, pos: 999 } });
	for (const c of ['a', 'b', 'c', 'd']) changes.push({ id: 'K' + c, updated_at: ts, fields: { title: 'sub ' + c, parent_id: 'P1', status: 'todo', created_at: ts, pos: 1 } });
	const res = await page.request.post('/api/sync', { data: { since: 0, changes } });
	console.log('seed', res.status());
	await page.reload();
	await page.locator('div.row[data-id="P1"]').getByTestId('check').click();
	await page.waitForTimeout(500);
	await page.getByRole('link', { name: 'Candy jar' }).click();
	await page.waitForTimeout(6000);
	console.log('aria', await page.locator('figure.jarwrap').getAttribute('aria-label'));
	await page.screenshot({ path: `test-results/jar-${seed}.png` });
	await page.reload();
	await page.waitForTimeout(6000);
	await page.screenshot({ path: `test-results/jar-${seed}-b.png` });
});
