import { expect, test, type Page } from '@playwright/test';

async function login(page: Page) {
	await page.goto('/');
	await expect(page.getByTestId('quick-add')).toBeVisible();
}
const settingsLink = (page: Page) => page.locator('aside').getByRole('link', { name: 'Settings', exact: true });

async function expectTheme(page: Page, mode: 'light' | 'dark') {
	const color = mode === 'dark' ? '#121315' : '#eef0f2';
	const manifest = mode === 'dark' ? '/manifest-dark.webmanifest' : '/manifest.webmanifest';
	await expect(page.locator('html')).toHaveAttribute('data-theme', mode);
	await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', mode);
	await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', color);
	await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', manifest);
	const response = await page.request.get(manifest);
	expect(await response.json()).toMatchObject({ id: '/', start_url: '/', display: 'standalone', theme_color: color, background_color: color });
}

test('light/dark: switching in settings applies instantly, survives a reload, and follows the system', async ({ page }) => {
	await page.emulateMedia({ colorScheme: 'light' });
	await login(page);
	await expectTheme(page, 'light');
	await settingsLink(page).click();
	const group = page.getByRole('group', { name: 'Theme' });
	await expect(page.getByLabel('Step size')).toBeVisible();
	await expect(page.getByRole('button', { name: 'New category' })).toBeEnabled();
	await group.getByRole('button', { name: 'Dark' }).click();
	await expectTheme(page, 'dark');
	await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(18, 19, 21)');
	await page.reload();
	await expectTheme(page, 'dark');
	await expect(group.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
	await group.getByRole('button', { name: 'Follow system' }).click();
	await expectTheme(page, 'light');
	await page.emulateMedia({ colorScheme: 'dark' });
	await expectTheme(page, 'dark');
	await group.getByRole('button', { name: 'Light' }).click();
	await expectTheme(page, 'light');
	await page.emulateMedia({ colorScheme: 'light' });
});

test('category editing: rename, create and archive all reach quick capture', async ({ page }, info) => {
	await login(page);
	const tag = info.project.name;
	await settingsLink(page).click();
	const card = page.getByRole('region', { name: 'Time categories' });

	// Create
	await card.getByRole('button', { name: 'New category' }).click();
	const sheet = page.getByRole('dialog', { name: 'New category' });
	await sheet.getByLabel('Name').fill('Piano practice ' + tag);
	await sheet.getByRole('group', { name: 'Default time bucket' }).getByRole('button', { name: 'Necessary' }).click();
	await sheet.getByLabel('Add common event').fill('Scales');
	await sheet.getByLabel('Add common event').press('Enter');
	await sheet.getByRole('button', { name: 'Save' }).click();
	await expect(sheet).toHaveCount(0);
	const row = card.getByRole('button', { name: new RegExp('Piano practice ' + tag) });
	await expect(row).toContainText('Necessary');

	// Selectable in quick capture, with its common events offered
	await page.goto('/logs?date=' + (tag === 'mobile' ? '2026-08-01' : '2026-08-02'));
	await page.getByRole('button', { name: 'Log a stretch', exact: true }).click();
	const capture = page.getByRole('dialog', { name: 'Log a stretch' });
	await capture.getByRole('button', { name: '30 min', exact: true }).click();
	await capture.getByRole('button', { name: new RegExp('Piano practice ' + tag) }).click();
	await expect(capture.getByRole('button', { name: 'Scales', exact: true })).toBeVisible();
	await capture.getByRole('button', { name: 'Close' }).click();

	// Archived categories no longer show in quick capture
	await settingsLink(page).click();
	await row.click();
	const edit = page.getByRole('dialog', { name: 'Edit category' });
	await edit.getByLabel(/Archived/).check();
	await edit.getByRole('button', { name: 'Save' }).click();
	await expect(row).toContainText('archived');
	await page.goto('/logs?date=' + (tag === 'mobile' ? '2026-08-01' : '2026-08-02'));
	await page.getByRole('button', { name: 'Log a stretch', exact: true }).click();
	await capture.getByRole('button', { name: '30 min', exact: true }).click();
	// Task tiers are journal categories too
	await expect(capture.getByRole('button', { name: /ACADEMICS\/WORK/ })).toBeVisible();
	await expect(capture.getByRole('button', { name: new RegExp('Piano practice ' + tag) })).toHaveCount(0);
	await capture.getByRole('button', { name: 'Close' }).click();

	// An unused custom category can be deleted; a backdrop tap with unsaved edits loses nothing
	await settingsLink(page).click();
	await row.click();
	await edit.getByLabel('Name').fill('Changed but unsaved');
	await page.keyboard.press('Escape');
	await expect(edit.getByText('Unsaved changes')).toBeVisible();
	await edit.getByRole('button', { name: 'Delete' }).click();
	await edit.getByRole('button', { name: 'Confirm delete' }).click();
	await expect(edit).toHaveCount(0);
	await expect(row).toHaveCount(0);
});

test('historical usage sorts first; rare tags can be searched, archived and restored', async ({ page }, info) => {
	await login(page);
	const date = info.project.name === 'mobile' ? '2026-08-03' : '2026-08-04';
	const frequentName = 'Z frequent library ' + info.project.name;
	async function addTag(name: string, description = '') {
		const res = await page.request.post('/api/time/tags', { data: { name, description } });
		expect(res.ok()).toBe(true);
		return await res.json() as { id: string; name: string };
	}
	const frequent = await addTag(frequentName);
	const rare = await addTag('Z rare tag ' + info.project.name, 'Remote station ' + info.project.name);
	for (let i = 0; i < 8; i++) await addTag('A candidate tag ' + info.project.name + ' ' + i);
	const entries = await page.request.post('/api/time/entries', { data: Array.from({ length: 4 }, (_, i) => ({
		date, start_min: 60 + i * 30, duration_min: 20, title: i === 3 ? 'Entry to review' : 'Library entry',
		category_id: 'growth', tags: i === 3 ? [] : [frequent.id]
	})) });
	expect(entries.ok()).toBe(true);
	await page.goto('/logs?date=' + date);
	await page.getByRole('button', { name: /Entry to review/ }).click();
	const review = page.getByRole('dialog', { name: 'Review time block' });
	const picker = review.getByRole('group', { name: 'Tags', exact: true });
	await expect(picker.getByRole('button').first()).toHaveText(frequentName);
	await expect(picker.getByRole('button', { name: rare.name, exact: true })).toHaveCount(0);
	await picker.getByRole('searchbox').fill(rare.name);
	await picker.getByRole('button', { name: rare.name, exact: true }).click();
	await review.getByRole('button', { name: 'Save review' }).click();
	await expect(review).toHaveCount(0);
	await settingsLink(page).click();
	const manager = page.getByRole('region', { name: 'Tags', exact: true });
	await expect(manager.getByText('Tags label log entries so you can filter logs by them.')).toBeVisible();
	await manager.getByRole('searchbox', { name: 'Search tags' }).fill('Remote station ' + info.project.name);
	const chip = manager.getByRole('button', { name: new RegExp(rare.name) });
	await chip.click();
	const editor = page.getByRole('dialog', { name: 'Edit tag' });
	await expect(editor.getByText('1 use', { exact: true })).toBeVisible();
	await editor.getByRole('button', { name: 'Archive', exact: true }).click();
	await expect(chip).toHaveCount(0);
	await manager.getByRole('button', { name: 'Archived' }).click();
	await chip.click();
	await editor.getByRole('button', { name: 'Restore', exact: true }).click();
	await manager.getByRole('button', { name: 'Archived' }).click();
	await expect(chip).toBeVisible();
});
