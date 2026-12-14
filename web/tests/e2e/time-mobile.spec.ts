import { expect, test, type Page } from '@playwright/test';
import { journalCategories } from './legacy-categories.ts';

test.beforeEach(async ({ request }) => { await journalCategories(request); });

// Logs and Done are hidden by default; these tests navigate through them
test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => { if (localStorage.getItem('candy-nav-hidden') === null) localStorage.setItem('candy-nav-hidden', '[]'); });
});

async function login(page:Page) {
	await page.goto('/');
	await expect(page.getByTestId('quick-add')).toBeVisible();
}

async function expectNoOverflow(page:Page) {
	await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

test('a late-arriving common event does not change the option under the finger', async ({page}, info) => {
	test.skip(info.project.name !== 'mobile');
	await login(page);
	const date = '2026-09-06';
	await page.goto('/logs?date=' + date);
	let release!: () => void;
	const held = new Promise<void>(resolve => { release = resolve; });
	const { growth } = await journalCategories(page.request);
	await page.route('**/api/time/suggestions?category_id=' + growth, async route => {
		await held;
		await route.fulfill({json: ['Late history event']});
	});
	await page.getByRole('button', {name: 'Log a stretch', exact: true}).tap();
	const sheet = page.getByRole('dialog');
	await sheet.getByRole('button', {name:'20 min', exact: true}).tap();
	await sheet.getByRole('button', {name: /Mind \/ Growth/}).tap();
	const reading = sheet.getByRole('button', {name: 'Reading', exact: true});
	await reading.tap({trial: true});
	const bounds = (await reading.boundingBox())!;
	const response = page.waitForResponse(r => r.url().includes('/api/time/suggestions?'));
	release();
	await (await response).finished();
	await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
	await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
	await expect(sheet.getByText('Reading', {exact: true})).toBeVisible();
	await sheet.getByRole('group', {name: 'Happiness'}).getByRole('button', {name: '8', exact: true}).tap();
	await sheet.getByRole('group', {name: 'Meaning'}).getByRole('button', {name: '6', exact: true}).tap();
	await sheet.getByLabel('Note').fill('Quiet morning');
	await sheet.getByRole('button', {name: 'Save', exact: true}).tap();
	await expect(sheet.getByLabel('Start time')).toHaveValue('00:20');
	const rows = await (await page.request.get('/api/time/entries?date=' + date)).json();
	expect(rows).toMatchObject([{title: 'Reading', happiness: 8, meaning: 6, note: 'Quiet morning', duration_min: 20}]);
});

test('consecutive quick captures keep one browser history entry; back closes the sheet before leaving the list', async({page}, info)=>{
	test.skip(info.project.name !== 'mobile');
	await login(page);
	await page.locator('aside').getByRole('link', {name:'Logs'}).tap();
	const date='2026-09-05';
	await page.getByLabel('Log date').fill(date);
	const add=page.getByRole('button',{name:'Log a stretch',exact:true});
	await expect(add).toBeEnabled();
	const initialLength=await page.evaluate(()=>history.length);
	await add.tap();
	const sheet=page.getByRole('dialog',{name:'Log a stretch'});
	for (const end of ['00:20','00:40']) {
		await sheet.getByRole('button',{name:'20 min',exact:true}).tap();
		await sheet.getByRole('button',{name:/Mind \/ Growth/}).tap();
		await sheet.getByRole('button',{name:'Reading',exact:true}).tap();
		await sheet.getByRole('group',{name:'Happiness'}).getByRole('button',{name:'8',exact:true}).tap();
		await sheet.getByRole('button',{name:'Save',exact:true}).tap();
		await expect(sheet.getByLabel('Start time')).toHaveValue(end);
	}
	expect(await page.evaluate(()=>history.length)).toBe(initialLength+1);
	await page.goBack();
	await expect(sheet).toHaveCount(0);
	await expect(add).toBeVisible();
	await expect(page.getByLabel('Log date')).toHaveValue(date);
	await expect(page.getByRole('button',{name:/Reading/})).toHaveCount(2);
	await page.goBack();
	await expect(page.getByTestId('quick-add')).toBeVisible();
});

for (const width of [320,390]) {
	test(`long titles, stats, bottom nav and settings editing on a ${width}px touch screen`, async({page}, info)=>{
		test.skip(info.project.name!=='mobile');
		await page.setViewportSize({width,height:width===320?568:844});
		await page.emulateMedia({reducedMotion:'reduce'});
		await login(page);

		const date=width===320?'2026-09-02':'2026-09-03';
		const title='ReadingJournalWithoutSpaces'.repeat(5);
		const name='Buddy '+width;
		const tag=await (await page.request.post('/api/time/tags',{data:{name,description:''}})).json();
		const entries=await page.request.post('/api/time/entries',{
			data:[{date,start_min:0,duration_min:40,title,category_id:'untiered',happiness:9,meaning:9,tags:[tag.id]},
				{date,start_min:40,duration_min:20,title:'Walk',category_id:'maintenance',happiness:3,meaning:4}]
		});
		expect(entries.ok()).toBe(true);
		const nav=page.locator('aside');
		await nav.getByRole('link',{name:'Logs',exact:true}).tap();
		await page.getByLabel('Log date').fill(date);
		await expect(page.getByRole('button',{name:new RegExp(title)})).toBeVisible();
		await expectNoOverflow(page);
		await page.getByRole('button',{name:'Review',exact:true}).tap();
		await expect(page.getByRole('heading',{name:'Time by bucket'})).toBeVisible();
		await expect(page.getByRole('heading',{name:'Tags',exact:true})).toBeVisible();
		await expectNoOverflow(page);
		await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
		const bottom=page.getByRole('button',{name:/Walk/}).last();
		const lastRow=await bottom.boundingBox();
		const bar=await nav.boundingBox();
		expect(lastRow!.y+lastRow!.height).toBeLessThanOrEqual(bar!.y+1);
		await bottom.tap();
		await expect(page.getByRole('dialog')).toBeVisible();
		await page.getByRole('button',{name:'Close',exact:true}).tap();
		await nav.getByRole('link',{name:'Settings',exact:true}).tap();
		await expect(page.getByLabel('Step size')).toBeVisible();
		// Section cards rise in on load; measure after the animation so both boxes come from the same frame
		await page.waitForFunction(()=>document.getAnimations().every((a)=>a.playState!=='running'));
		const sleep=await page.getByLabel('Bedtime',{exact:true}).boundingBox();
		const wake=await page.getByLabel('Wake time',{exact:true}).boundingBox();
		expect(Math.abs(wake!.y-sleep!.y)).toBeLessThan(2);
		expect(wake!.height).toBeGreaterThanOrEqual(44);
		const manager=page.getByRole('region',{name:'Tags',exact:true});
		await expect(manager.getByRole('heading',{name:'Tags',exact:true})).toBeVisible();
		await manager.getByRole('searchbox',{name:'Search tags'}).fill(name);
		await manager.getByLabel('Sort tags').selectOption('name');
		const savedUnit=await page.getByLabel('Step size').inputValue();
		const unsavedUnit=savedUnit==='15'?'5':'15';
		await page.getByLabel('Step size').selectOption(unsavedUnit);
		await manager.getByRole('button',{name:new RegExp(name)}).tap();
		await expect(page.getByRole('dialog',{name:'Edit tag'})).toBeVisible();
		await expect(page.getByLabel('Name',{exact:true})).toBeFocused();
		await page.getByLabel('Description',{exact:true}).fill('Long description '.repeat(32));
		await page.getByRole('button',{name:'Save tag'}).tap();
		await expect(page.getByText('Tag updated')).toBeVisible();
		await expect(page.getByLabel('Step size')).toHaveValue(unsavedUnit);
		await expectNoOverflow(page);
		await page.goBack();
		await expect(page.getByRole('heading',{name:'Logs',exact:true})).toBeVisible();
		const persisted=await (await page.request.get('/api/time/config')).json();
		expect(String(persisted.settings.unit_min)).toBe(savedUnit);
		expect(persisted.tags.find((t:{id:string})=>t.id===tag.id)?.description).toBe('Long description '.repeat(32).slice(0, 500));
	});
}

test('the bottom drawer closes on a swipe down, and task details open inside the drawer', async({page}, info)=>{
	test.skip(info.project.name!=='mobile');
	await login(page);
	await page.goto('/logs?date=2026-09-07');
	await page.getByRole('button',{name:'Log a stretch',exact:true}).tap();
	const sheet=page.getByRole('dialog',{name:'Log a stretch'});
	await expect(sheet).toBeVisible();
	await sheet.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
	const head=(await sheet.locator('header').boundingBox())!;
	const x=head.x+head.width/3, y=head.y+head.height/2;
	const cdp=await page.context().newCDPSession(page);
	await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
	for (let i=1;i<=8;i++) await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+i*30}]});
	await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
	await expect(sheet).toHaveCount(0);

	const title='Drawer detail-'+Date.now();
	const task=await (await page.request.post('/api/tasks',{data:{title}})).json();
	await page.goto('/');
	await page.locator(`div.row[data-id="${task.id}"]`).getByTestId('open-detail').tap();
	const detail=page.getByRole('dialog',{name:'Task details'});
	await expect(detail.getByLabel('Task title')).toHaveValue(title);
	await expect(page).toHaveURL(/\/$/);
	await page.goBack();
	await expect(detail).toHaveCount(0);
	await expect(page.getByTestId('quick-add')).toBeVisible();
});
