import { expect, test, type Page } from '@playwright/test';

async function signIn(page: Page) {
	await page.goto('/');
	await expect(page.getByTestId('quick-add')).toBeVisible();
}
async function seed(page: Page, date: string, title: string) {
	const result = await page.request.post('/api/time/entries', {
		data: { date, title, start_min:480, duration_min:20, category_id:'growth' }
	});
	expect(result.ok()).toBe(true);
}
function cacheKeys(page: Page) {
	return page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('candy-time-v2:')));
}
function dayNumber(project: string, offset: number) {
	return '2025-10-' + String((project === 'mobile' ? 1 : 16) + offset).padStart(2,'0');
}
test.beforeEach(async ({ page }) => { await signIn(page); });

test('reopens a viewed day offline, switches to an uncached day, and refetches once back online', async ({ page,context },info) => {
	const day = dayNumber(info.project.name,0);
	const missing = dayNumber(info.project.name,1);
	await seed(page,day,'Cached reading');
	await seed(page,missing,'New entry after reconnect');
	await page.goto('/logs?date='+day);
	await expect(page.getByText('Cached reading',{exact:true})).toBeVisible();
	await page.waitForFunction(() => !!navigator.serviceWorker.controller);
	await context.setOffline(true);
	await page.reload();
	await expect(page.getByText('Cached reading',{exact:true})).toBeVisible();
	await expect(page.getByRole('button',{name:/Log a stretch/})).toBeEnabled();
	await page.getByLabel('Log date').fill(missing);
	await expect(page.getByText('Cached reading',{exact:true})).toHaveCount(0);
	await expect(page.getByText(/cached/).first()).toBeVisible();
	await context.setOffline(false);
	await expect(page.getByText('New entry after reconnect',{exact:true})).toBeVisible();
});

test('an open review draft survives going offline and saves once reconnected', async ({ page,context },info) => {
	const day = dayNumber(info.project.name,6);
	await seed(page,day,'Review after the walk');
	await page.goto('/logs?date='+day+'&view=review');
	await page.getByRole('button',{name:/Review after the walk/}).click();
	const sheet = page.getByRole('dialog',{name:'Review time block'});
	const note = sheet.getByLabel('One-line detail');
	const save = sheet.getByRole('button',{name:'Save review'});
	await note.fill('Walked by the river');
	await context.setOffline(true);
	await expect(save).toBeDisabled();
	await note.fill('Walked by the river and watched the sunset');
	await context.setOffline(false);
	await expect(save).toBeEnabled();
	await expect(note).toHaveValue('Walked by the river and watched the sunset');
	await save.click();
	await expect(sheet).toHaveCount(0);
	const rows = await (await page.request.get('/api/time/entries?date='+day)).json();
	expect(rows).toMatchObject([{title:'Review after the walk',note:'Walked by the river and watched the sunset'}]);
});

test('a slow response does not steal the current date or its timeline', async ({ page },info) => {
	const first = dayNumber(info.project.name,2), second = dayNumber(info.project.name,3);
	await seed(page,first,'Slow first day');
	await seed(page,second,'Second day that returns first');
	await page.goto('/logs?date='+second);
	await expect(page.getByText('Second day that returns first',{exact:true})).toBeVisible();
	let release!: () => void;
	const held = new Promise<void>((resolve) => { release = resolve; });
	let started!: () => void;
	const pending = new Promise<void>((resolve) => { started = resolve; });
	await page.route('**/api/time/entries?date='+first,async (route) => {
		const res = await route.fetch();
		started();
		await held;
		await route.fulfill({response:res});
	});
	await page.getByLabel('Log date').fill(first);
	await pending;
	await page.getByLabel('Log date').fill(second);
	await expect(page.getByText('Second day that returns first',{exact:true})).toBeVisible();
	const response = page.waitForResponse((r) => r.url().endsWith('/entries?date='+first));
	release();
	await (await response).finished();
	await expect(page.getByLabel('Log date')).toHaveValue(second);
	await expect(page.getByText('Slow first day',{exact:true})).toHaveCount(0);
	await expect(page.getByText('Second day that returns first',{exact:true})).toBeVisible();
});

test('a write in another window updates the timeline in both', async ({ page,context },info) => {
	const day = dayNumber(info.project.name,4);
	await page.request.put('/api/time/settings',{data:{unit_min:10,sleep:Array(7).fill({start:1350,end:480})}});
	await page.goto('/logs?date='+day);
	await expect(page.getByRole('button',{name:'Fill in sleep'})).toBeEnabled();
	const second = await context.newPage();
	await second.goto('/logs?date='+day);
	await second.getByRole('button',{name:'Fill in sleep'}).click();
	await expect(second.getByRole('button',{name:/00:00 08:00 Sleep/})).toBeVisible();
	await expect(page.getByRole('button',{name:/00:00 08:00 Sleep/})).toBeVisible();
});

test('restoring a backup updates other windows immediately', async ({ page,context },info) => {
	const day = dayNumber(info.project.name,5);
	await seed(page,day,'Entry before restore');
	await page.goto('/logs?date='+day);
	await expect(page.getByText('Entry before restore',{exact:true})).toBeVisible();
	const backup = await (await page.request.get('/api/export')).json();
	backup.time.entries.find((e: {date:string}) => e.date === day).title = 'Entry in the backup';
	const other = await context.newPage();
	await other.goto('/settings');
	await other.locator('input[type=file]').setInputFiles({name:'journal-test.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
	await other.getByRole('button',{name:'Confirm replace'}).click();
	await expect(page.getByText('Entry in the backup',{exact:true})).toBeVisible();
	await expect(page.getByText('Entry before restore',{exact:true})).toHaveCount(0);
});

test('browsing day by day evicts the oldest snapshot and keeps the most recent days', async ({ page }) => {
	const iso = (day: number) => '2024-03-'+String(day).padStart(2,'0');
	const key = (day: number) => 'candy-time-v2:'+iso(day)+'/'+iso(day);
	await page.goto('/logs?date='+iso(1));
	for (let day=1; day<=26; day++) {
		if (day > 1) await page.getByLabel('Log date').fill(iso(day));
		await page.waitForFunction((k) => localStorage.getItem(k) !== null,key(day));
	}
	const days = (await cacheKeys(page)).filter((key) => !key.endsWith('config'));
	expect(days).toHaveLength(24);
	expect(days).not.toContain(key(1));
	expect(days).not.toContain(key(2));
	expect(days).toContain(key(26));
});
