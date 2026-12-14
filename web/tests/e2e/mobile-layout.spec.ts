import { expect, test, type Locator, type Page } from '@playwright/test';

// Logs and Done are hidden by default; these tests navigate through them
test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => { if (localStorage.getItem('candy-nav-hidden') === null) localStorage.setItem('candy-nav-hidden', '[]'); });
});

async function expectFit(container: Locator) {
	await expect.poll(() => container.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
}

const sheetBody = (page: Page) => page.getByRole('dialog').locator('.sheet-body');

test.beforeEach(async ({ page }, info) => {
	test.skip(info.project.name !== 'mobile');
	await page.setViewportSize({ width: 320, height: 568 });
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/');
	await expect(page.getByTestId('quick-add')).toBeVisible();
});

test('deep subtask titles, the draft row and details fit a phone width', async ({ page }) => {
	const longTitle = 'TaskWithoutSpaces'.repeat(10);
	let parent: string | null = null;
	for (let depth = 0; depth <= 20; depth++) {
		const response = await page.request.post('/api/tasks', { data: {
			title: depth === 0 ? longTitle : 'Subtask ' + depth, parent_id: parent
		} });
		expect(response.ok()).toBe(true);
		parent = (await response.json()).id;
	}
	await page.reload();
	const row = page.locator(`.row[data-id="${parent}"]`);
	const title = row.getByTestId('title');
	await expect(title).toHaveValue('Subtask 20');
	for (const width of [320, 360, 390, 430]) {
		await page.setViewportSize({ width, height: 700 });
		await expectFit(page.locator('html'));
		expect((await title.boundingBox())!.width).toBeGreaterThan(80);
	}
	await page.setViewportSize({ width: 320, height: 568 });
	await title.press('Enter');
	const draft = page.getByTestId('draft');
	await expect(draft).toBeFocused();
	expect((await draft.boundingBox())!.width).toBeGreaterThan(80);
	await draft.press('Escape');
	await row.getByTestId('open-detail').tap();
	await expectFit(sheetBody(page));
	const childTitle = longTitle + '-child';
	await sheetBody(page).getByPlaceholder('Add a subtask…').fill(childTitle);
	await sheetBody(page).getByRole('button', { name: 'Add subtask' }).tap();
	await expect(sheetBody(page).getByRole('button', { name: childTitle, exact: true })).toBeVisible();
	await expectFit(sheetBody(page));
	await page.goto('/task/' + parent);
	await expect(page.getByLabel('Task title')).toHaveValue('Subtask 20');
	await expectFit(page.locator('html'));
});

test('the Done list search box and every filter fit the screen width', async ({ page }) => {
	await page.getByRole('link', { name: 'Done' }).tap();
	await page.getByRole('button', { name: 'Search', exact: true }).tap();
	await page.getByPlaceholder('Search completed titles').fill('Search');
	await expectFit(page.locator('html'));
	await expectFit(page.locator('.filters'));
	await expect(page.getByRole('button', { name: 'No tier' })).toBeInViewport({ ratio: 1 });
});

test('times, long tags and event names in the time form fit a phone width', async ({ page }) => {
	const date = '2026-10-08';
	const longName = 'UnbrokenName'.repeat(6);
	const tag = await page.request.post('/api/time/tags', { data: { name: longName, description: '' } });
	expect(tag.ok()).toBe(true);
	const entries = await page.request.post('/api/time/entries', { data: [
		{ date, start_min: 0, duration_min: 20, title: longName, category_id: 'untiered' }
	] });
	expect(entries.ok()).toBe(true);
	await page.goto('/logs?date=' + date);
	await page.getByRole('button', { name: 'Log a stretch', exact: true }).tap();
	await expect(sheetBody(page).getByLabel('Start time')).toBeVisible();
	await expectFit(sheetBody(page));
	await page.getByRole('button', { name: 'Close', exact: true }).tap();
	await page.getByRole('button', { name: new RegExp(longName) }).tap();
	const sheet = sheetBody(page);
	await sheet.getByText('Split or delete the original entry', { exact: true }).tap();
	await expectFit(sheet);
	await sheet.getByLabel('Search or add tag').fill('New tag');
	await expectFit(sheet);
	await page.getByRole('button', { name: 'Close', exact: true }).tap();
	await page.goto('/settings');
	await page.getByRole('button', { name: 'New category' }).tap();
	await sheet.getByLabel('Add common event').fill(longName);
	await sheet.getByLabel('Add common event').press('Enter');
	await expect(sheet.getByRole('button', { name: 'Remove ' + longName })).toBeVisible();
	await expectFit(sheet);
});
