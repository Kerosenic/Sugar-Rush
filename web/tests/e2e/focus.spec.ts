import { expect, test } from '@playwright/test';

test('focus: create a tier, run the stopwatch past a minute, stop, and see the time in the stats', async ({ page }, info) => {
	await page.clock.install();
	await page.goto('/time');
	await expect(page.getByRole('heading', { name: 'Time' })).toBeVisible();
	await expect(page).toHaveTitle('Time · Sugar Rush');

	const name = 'Deep ' + info.project.name;
	await page.getByRole('button', { name: 'New tier' }).click();
	const sheet = page.getByRole('dialog', { name: 'New tier' });
	await sheet.getByLabel('Name').fill(name);
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet).toHaveCount(0);
	const chips = page.getByRole('group', { name: 'Tier' });
	await expect(chips.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');

	await page.getByRole('group', { name: 'Timer mode' }).getByRole('button', { name: 'Stopwatch' }).click();
	await page.getByRole('button', { name: 'Start', exact: true }).click();
	await page.clock.runFor(65_000);
	await expect(page.getByTestId('focus-digits')).toHaveText(/^01:0\d\.\d{3}$/);
	await page.getByRole('button', { name: 'Stop', exact: true }).click();
	await expect(page.getByTestId('focus-digits')).toHaveText('00:00.000');

	const stats = page.getByTestId('focus-stats');
	await expect(stats).toContainText(/Today\s*0:01:0\d/);
	await expect(stats).toContainText(/Week\s*0:01:0\d/);
	await stats.click();
	const table = page.getByRole('dialog', { name: 'Focus time' });
	await expect(table.getByRole('row', { name: new RegExp(name) })).toContainText(/0:01:0\d/);

	// The session is on the server, not just in the local outbox
	const res = await page.request.get('/api/focus/stats');
	const body = await res.json() as { tiers: { name: string; total_sec: number }[] };
	expect(body.tiers.find((t) => t.name === name)?.total_sec).toBe(65);
});

test('focus: timer settings persist after a reload', async ({ page }) => {
	await page.goto('/time');
	await page.getByRole('button', { name: 'Timer settings' }).click();
	const sheet = page.getByRole('dialog', { name: 'Timer settings' });
	await sheet.getByLabel('Focus (min)').fill('40');
	await sheet.getByLabel('Long break every (focus sessions)').fill('3');
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(page.getByTestId('focus-digits')).toHaveText('40:00');

	await page.reload();
	await expect(page.getByTestId('focus-digits')).toHaveText('40:00');
	await page.getByRole('button', { name: 'Timer settings' }).click();
	await expect(sheet.getByLabel('Focus (min)')).toHaveValue('40');
	await expect(sheet.getByLabel('Long break every (focus sessions)')).toHaveValue('3');
	// Restore defaults for the other project run sharing this database
	await sheet.getByLabel('Focus (min)').fill('25');
	await sheet.getByLabel('Long break every (focus sessions)').fill('4');
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet).toHaveCount(0);
});
