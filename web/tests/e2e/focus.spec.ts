import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('focus: a stopwatch run on a task counts for its tier, is logged in the journal, and tracks its craft', async ({ page }, info) => {
	const request = page.request;
	// An open top-level task in tier 2 and a craft (journal tag) to track
	const title = 'Sculpt ' + info.project.name + ' ' + randomUUID().slice(0, 6);
	const ts = new Date().toISOString();
	const taskId = randomUUID();
	expect((await request.post('/api/sync', { data: { since: 0, changes: [
		{ id: taskId, updated_at: ts, fields: { title, status: 'todo', tier: 2, created_at: ts, pos: 0 } }
	] } })).ok()).toBe(true);
	const craft = await (await request.post('/api/time/tags', { data: { name: 'Modeling ' + info.project.name, description: '' } })).json() as { id: string; name: string };
	const before = await (await request.get('/api/focus/stats')).json() as { tiers: { id: number; total_sec: number }[] };
	const tier2Before = before.tiers.find((t) => t.id === 2)?.total_sec ?? 0;

	// A day of its own, so the journal minutes the run covers are still empty (runs only fill gaps)
	const day = info.project.name === 'mobile' ? '2025-03-11' : '2025-03-12';
	await page.clock.install({ time: new Date(day + 'T10:00:00+08:00') });
	await page.goto('/time');
	await expect(page.getByRole('heading', { name: 'Time' })).toBeVisible();
	await expect(page).toHaveTitle('Time · Sugar Rush');

	// Picking the task makes its tier the run's tier
	await page.getByTestId('timer-task').selectOption(taskId);
	const chips = page.getByRole('group', { name: 'Tier' });
	await expect(chips.getByRole('button', { name: 'ACADEMICS/WORK', exact: true })).toHaveAttribute('aria-pressed', 'true');
	// Every tag is a chip in one scrolling row, like the tiers
	const tagChip = page.getByRole('group', { name: 'Tags' }).getByRole('button', { name: craft.name, exact: true });
	await tagChip.click();
	await expect(tagChip).toHaveAttribute('aria-pressed', 'true');

	await page.getByRole('group', { name: 'Timer mode' }).getByRole('button', { name: 'Stopwatch' }).click();
	await page.getByRole('button', { name: 'Start', exact: true }).click();
	await page.clock.runFor(65_000);
	await expect(page.getByTestId('focus-digits')).toHaveText(/^01:0\d\.\d{3}$/);
	await page.getByRole('button', { name: 'Stop', exact: true }).click();
	await expect(page.getByTestId('focus-digits')).toHaveText('00:00.000');

	const stats = page.getByTestId('focus-stats');
	await stats.click();
	const sheet = page.getByRole('dialog', { name: 'Focus time' });
	await expect(sheet.getByRole('row', { name: /ACADEMICS\/WORK/ })).toBeVisible();

	// On the server: tier 2 gained the run, and the journal has an entry titled after the task with the craft
	await expect.poll(async () => {
		const s = await (await request.get('/api/focus/stats')).json() as { tiers: { id: number; total_sec: number }[] };
		return (s.tiers.find((t) => t.id === 2)?.total_sec ?? 0) - tier2Before;
	}).toBe(65);
	const logged = (await (await request.get('/api/time/entries?date=' + day)).json() as { title: string; category_id: string; tags: string[]; task_id: string | null }[])
		.filter((e) => e.title === title);
	expect(logged.length).toBeGreaterThan(0);
	expect(logged[0]).toMatchObject({ category_id: 'tier-2', task_id: taskId, tags: [craft.id] });

	// The craft table shows the logged time
	await expect(sheet.getByTestId('craft-stats').getByRole('row', { name: new RegExp(craft.name) })).toBeVisible();
});

test('focus: timer settings persist after a reload', async ({ page }) => {
	await page.goto('/time');
	await page.getByRole('button', { name: 'Timer settings' }).click();
	const sheet = page.getByRole('dialog', { name: 'Timer settings' });
	// The default break tier is the task tier named BREAK
	await expect(sheet.getByTestId('break-tier')).toHaveValue('1');
	await sheet.getByLabel('Focus (min)').fill('40');
	await sheet.getByLabel('Long break every (focus sessions)').fill('3');
	await sheet.getByTestId('break-tier').selectOption('');
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet).toHaveCount(0);
	await expect(page.getByTestId('focus-digits')).toHaveText('40:00');

	await page.reload();
	await expect(page.getByTestId('focus-digits')).toHaveText('40:00');
	await page.getByRole('button', { name: 'Timer settings' }).click();
	await expect(sheet.getByLabel('Focus (min)')).toHaveValue('40');
	await expect(sheet.getByLabel('Long break every (focus sessions)')).toHaveValue('3');
	await expect(sheet.getByTestId('break-tier')).toHaveValue('');
	// Restore defaults for the other project run sharing this database
	await sheet.getByLabel('Focus (min)').fill('25');
	await sheet.getByLabel('Long break every (focus sessions)').fill('4');
	await sheet.getByTestId('break-tier').selectOption('1');
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet).toHaveCount(0);
});
