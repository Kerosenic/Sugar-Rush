import { expect, test, type Page } from '@playwright/test';
import { restoreOldCategories } from './legacy-categories.ts';

test.beforeEach(async ({ request }) => { await restoreOldCategories(request); });

// Logs and Done are hidden by default; these tests navigate through them
test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => { if (localStorage.getItem('candy-nav-hidden') === null) localStorage.setItem('candy-nav-hidden', '[]'); });
});

test.beforeEach(async ({ page, isMobile }) => {
	test.skip(isMobile, 'desktop physical keyboard and focus handling');
	await page.goto('/');
	await expect(page.getByTestId('quick-add')).toBeVisible();
});

async function openDay(page: Page, date: string) {
	await page.getByRole('link', { name: 'Logs', exact: true }).click();
	await page.getByLabel('Log date').fill(date);
	await expect(page.getByRole('button', {name: /Log a stretch/})).toBeEnabled();
}

test('quick capture lets Enter activate the focused button and Escape return to the opener', async ({page}) => {
	await openDay(page, '2026-10-13');
	const opener = page.getByRole('button', {name:/Log a stretch/});
	await opener.focus();
	await page.keyboard.press('Enter');
	const sheet = page.getByRole('dialog', {name:'Log a stretch'});
	await expect(sheet.getByRole('heading')).toBeFocused();
	await sheet.getByRole('button', {name:'40 min',exact:true}).press('Enter');
	await expect(sheet.getByRole('button', {name:/Mind \/ Growth/})).toBeVisible();
	// Task-tier categories come first: step the highlight (ArrowDown = 2, ArrowRight = 1) to Body / Enjoyment
	const config = await (await page.request.get('/api/time/config')).json() as { categories: { id: string; system?: boolean; archived: boolean }[] };
	const body = config.categories.filter((c) => !c.system && !c.archived).findIndex((c) => c.id === 'body');
	for (let i = 0; i < Math.floor(body / 2); i++) await page.keyboard.press('ArrowDown');
	if (body % 2) await page.keyboard.press('ArrowRight');
	await page.keyboard.press('Enter');
	await expect(sheet.getByRole('button',{name:'Walk',exact:true})).toBeVisible();
	await sheet.getByRole('button',{name:'Walk',exact:true}).press('Enter');
	await page.keyboard.press('Backspace');
	await expect(sheet.getByRole('button',{name:'Walk',exact:true})).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(sheet).toHaveCount(0);
	await expect(opener).toBeFocused();
});

test('reduced motion keeps full keyboard entry, and 0 saves a score of ten', async ({page}) => {
	await page.emulateMedia({reducedMotion:'reduce'});
	const date = '2026-10-14';
	await openDay(page,date);
	await page.getByRole('button',{name:/Log a stretch/}).focus();
	await page.keyboard.press('n');
	const sheet = page.getByRole('dialog');
	await expect(sheet).toHaveCSS('animation-name','none');
	for (const key of ['4','0','Enter','a']) await page.keyboard.press(key);
	await sheet.getByRole('textbox',{name:'Event name'}).fill('Keyboard review');
	await page.keyboard.press('Enter');
	await page.keyboard.press('0');
	await page.keyboard.press('Enter');
	await expect(sheet.getByLabel('Start time')).toHaveValue('00:40');
	await sheet.getByRole('button',{name:'Close'}).press('Enter');
	await expect(sheet).toHaveCount(0);
	const rows = await (await page.request.get('/api/time/entries?date='+date)).json();
	expect(rows).toHaveLength(1);
	expect(rows[0]).toMatchObject({title:'Keyboard review', start_min:0, duration_min:40, happiness:10});
});

test('review sliders work from the keyboard and durations past the day are rejected', async ({page}) => {
	const date = '2026-10-15';
	await page.request.post('/api/time/entries', {data:{date, start_min:480, duration_min:60, title:'Study together',category_id:'growth'}});
	await openDay(page,date);
	const row=page.getByRole('button',{name:/Study together/});
	await row.click();
	const sheet=page.getByRole('dialog',{name:'Review time block'});
	await sheet.getByLabel('Duration (minutes)').fill('1440');
	await expect(sheet.getByRole('button',{name:'Save review'})).toBeDisabled();
	await sheet.getByLabel('Duration (minutes)').fill('60');
	await sheet.getByText('Fine-tune primary colors',{exact:true}).click();
	const slider=sheet.getByRole('slider',{name:'Growth share'});
	await slider.press('ArrowLeft');
	await expect(slider).toHaveValue('99');
	await sheet.getByRole('button',{name:'Save review'}).click();
	await expect(sheet).toHaveCount(0);
	await row.click();
	await sheet.getByText('Fine-tune primary colors',{exact:true}).click();
	await expect(slider).toHaveValue('99');
	await page.keyboard.press('Escape');
	await expect(row).toBeFocused();
});

test('a backdrop tap closes the sheet; with unsaved edits it only warns', async ({page}) => {
	const date = '2026-10-16';
	await page.request.post('/api/time/entries', {data:{date, start_min:600, duration_min:30, title:'Backdrop test',category_id:'growth'}});
	await openDay(page,date);
	const row = page.getByRole('button',{name:/Backdrop test/});
	const sheet = page.getByRole('dialog',{name:'Review time block'});
	await row.click();
	await expect(sheet).toBeVisible();
	await page.mouse.click(12, 12);
	await expect(sheet).toHaveCount(0);
	await row.click();
	await sheet.getByLabel('One-line detail').fill('Not saved yet');
	await page.mouse.click(12, 12);
	await expect(sheet.getByText('Unsaved changes')).toBeVisible();
	await expect(sheet).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(sheet).toBeVisible();
	await sheet.getByRole('button',{name:'Close'}).click();
	await expect(sheet).toHaveCount(0);
});
