import { expect, test, type Locator, type Page } from '@playwright/test';
import { journalCategories } from './legacy-categories.ts';

test.beforeEach(async ({ request }) => { await journalCategories(request); });

async function login(page: Page) {
	await page.goto('/');
	await expect(page.getByTestId('quick-add')).toBeVisible();
}

async function beginCapture(page: Page, date: string, title: string, start?: string) {
	await page.goto('/logs?date=' + date);
	await page.getByRole('button', { name: 'Log a stretch', exact: true }).tap();
	const sheet = page.getByRole('dialog', { name: 'Log a stretch' });
	if (start) await sheet.getByLabel('Start time').fill(start);
	await sheet.getByRole('button', { name: '20 min', exact: true }).tap();
	await sheet.getByRole('button', { name: /Mind \/ Growth/ }).tap();
	await sheet.getByRole('textbox', { name: 'Event name' }).fill(title);
	await sheet.getByRole('button', { name: 'Next' }).tap();
	return sheet;
}

async function saveCapture(sheet: Locator) {
	await sheet.getByRole('group', { name: 'Happiness' }).getByRole('button', { name: '8', exact: true }).tap();
	await sheet.getByRole('button', { name: 'Save', exact: true }).tap();
}

async function serverEntries(page: Page, date: string) {
	return (await (await page.request.get('/api/time/entries?date=' + date)).json()) as Array<{ title: string }>;
}

test.beforeEach(async ({ page }, info) => {
	test.skip(info.project.name !== 'mobile');
	await page.setViewportSize({ width: 360, height: 780 });
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await login(page);
});

test('saving shows the next slot right away and a slow server does not block entry', async ({ page }) => {
	const date = '2024-08-12';
	const title = 'Slow network instant save';
	let release!: () => void;
	let started!: () => void;
	const held = new Promise<void>(resolve => { release = resolve; });
	const requestStarted = new Promise<void>(resolve => { started = resolve; });
	await page.route('**/api/time/entries', async route => {
		if (route.request().method() !== 'POST') return route.continue();
		started();
		await held;
		await route.continue();
	});
	const sheet = await beginCapture(page, date, title);
	await saveCapture(sheet);
	await requestStarted;
	await expect(page.getByLabel('Start time')).toHaveValue('00:20');
	await sheet.getByRole('button', { name: 'Close' }).tap();
	await expect(page.getByRole('button', { name: new RegExp(title) })).toBeVisible();
	expect(await serverEntries(page, date)).toEqual([]);
	const pendingKey = await page.evaluate(() => Object.keys(localStorage).find(key => key.startsWith('candy-capture:')));
	expect(pendingKey).toBeTruthy();
	release();
	await expect.poll(async () => (await serverEntries(page, date)).length).toBe(1);
	await expect.poll(() => page.evaluate(key => localStorage.getItem(key), pendingKey!)).toBeNull();
});

test('offline entries survive a reload and sync once when the connection returns', async ({ page, context }) => {
	const date = '2024-08-13';
	const title = 'Keep logging offline';
	await page.goto('/logs?date=' + date);
	await expect(page.getByRole('button', { name: 'Log a stretch', exact: true })).toBeEnabled();
	await page.waitForFunction(() => !!navigator.serviceWorker.controller);
	await context.setOffline(true);
	const sheet = await beginCapture(page, date, title);
	await saveCapture(sheet);
	await expect(page.getByLabel('Start time')).toHaveValue('00:20');
	await sheet.getByRole('button', { name: 'Close' }).tap();
	await expect(page.getByRole('button', { name: new RegExp(title) })).toBeVisible();
	await page.reload();
	await expect(page.getByRole('button', { name: new RegExp(title) })).toBeVisible();
	expect(await serverEntries(page, date)).toEqual([]);
	await context.setOffline(false);
	await expect.poll(async () => (await serverEntries(page, date)).length).toBe(1);
	await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('candy-capture:')).length)).toBe(0);
	expect(await serverEntries(page, date)).toMatchObject([{ title }]);
});

test('a rejected entry is kept locally and uploads after a manual retry', async ({ page }) => {
	const date = '2024-08-14';
	const title = 'Keep failed entry';
	await page.route('**/api/time/entries', async route => {
		if (route.request().method() === 'POST') {
			await route.fulfill({ status: 409, json: { error: { code: 'TIME_OVERLAP', message: 'Pick the time slot again' } } });
		} else await route.continue();
	});
	const sheet = await beginCapture(page, date, title);
	await saveCapture(sheet);
	await sheet.getByRole('button', { name: 'Close' }).tap();
	const failure = page.getByRole('alert').filter({ hasText: title });
	await expect(failure).toContainText('Pick the time slot again');
	await expect(page.getByRole('button', { name: /00:00 24:00 Unfilled slot/ })).toBeVisible();
	await page.unroute('**/api/time/entries');
	await failure.getByRole('button', { name: 'Retry upload' }).tap();
	await expect.poll(async () => (await serverEntries(page, date)).length).toBe(1);
	expect(await serverEntries(page, date)).toMatchObject([{ title }]);
});

test('an overnight entry whose receipt is lost still lands once on each day', async ({ page }) => {
	const first = '2024-08-15', second = '2024-08-16';
	const title = 'Overnight reading';
	await page.route('**/api/time/entries', async route => {
		await route.fetch();
		await route.abort('connectionreset');
	}, { times: 1 });
	const sheet = await beginCapture(page, first, title, '23:50');
	await saveCapture(sheet);
	await expect(sheet.getByLabel('Start time')).toHaveValue('00:10');
	await sheet.getByRole('button', { name: 'Close' }).tap();
	await expect(page.getByLabel('Log date')).toHaveValue(second);
	await expect.poll(async () => (await serverEntries(page, second)).length).toBe(1);
	await page.reload();
	await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('candy-capture:')).length)).toBe(0);
	expect(await serverEntries(page, first)).toMatchObject([{ title, start_min: 1430, duration_min: 10 }]);
	expect(await serverEntries(page, second)).toMatchObject([{ title, start_min: 0, duration_min: 10 }]);
	await expect(page.getByRole('button', { name: /00:00 00:10 Overnight reading/ })).toBeEnabled();
});
