import { test, expect } from '@playwright/test';
import { journalCategories } from './legacy-categories.ts';

test.beforeEach(async ({ request }) => { await journalCategories(request); });

// Logs and Done are hidden by default; these tests navigate through them
test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => { if (localStorage.getItem('candy-nav-hidden') === null) localStorage.setItem('candy-nav-hidden', '[]'); });
});

test('consecutive time entries, sleep, review tags and atomic split',async({page},info)=>{
	const mobile=info.project.name==='mobile';
	const date=mobile?'2026-11-03':'2026-11-04';
	await page.goto('/');
	await page.request.put('/api/time/settings',{data:{unit_min:10,sleep:Array(7).fill({start:1350,end:480})}});
	await page.getByRole('link',{name:'Logs'}).click();
	await page.getByLabel('Log date').fill(date);
	await page.getByRole('button',{name:'Fill in sleep'}).click();
	await expect(page.getByRole('button',{name:/00:00 08:00 Sleep/})).toBeVisible();
	const dialog=page.getByRole('dialog');
	if (mobile) {
		await page.getByRole('button',{name:'Log a stretch',exact:true}).click();
		await dialog.getByRole('button',{name:'40 min',exact:true}).click();
		await dialog.getByRole('button',{name:/Mind \/ Growth/}).click();
		await dialog.getByRole('button',{name:'Reading',exact:true}).click();
		await dialog.getByRole('group',{name:'Happiness'}).getByRole('button',{name:'8',exact:true}).click();
		await dialog.getByRole('button',{name:'Save',exact:true}).click();
	} else {
		await page.getByRole('heading',{name:'Logs',exact:true}).click();
		for (const key of ['n','4','0','Enter','a']) await page.keyboard.press(key);
		await dialog.getByRole('textbox',{name:'Event name'}).fill('Reading');
		await page.keyboard.press('Enter');
		await page.keyboard.press('8');
		await page.keyboard.press('Enter');
	}
	await expect(dialog.getByLabel('Start time')).toHaveValue('08:40');
	await dialog.getByRole('button',{name:'Close'}).click();
	await page.getByRole('button',{name:'Review',exact:true}).click();
	const row=page.getByRole('button',{name:/08:00 08:40 Reading/});
	await row.click();
	await dialog.getByLabel('Search or add tag').fill('Companion');
	await dialog.getByLabel('Search or add tag').press('Enter');
	await expect(dialog.getByRole('button',{name:'Companion'})).toHaveAttribute('aria-pressed','true');
	await dialog.getByLabel('Note').fill('Remember this one');
	await dialog.getByRole('group',{name:'Meaning'}).getByRole('button',{name:'7',exact:true}).click();
	// Each entry picks its own time bucket (single select); sleep starts as Sleep / Necessary
	const buckets=dialog.getByRole('group',{name:'Time bucket'});
	await expect(buckets.getByRole('button',{name:'None',exact:true})).toHaveAttribute('aria-pressed','true');
	await buckets.getByRole('button',{name:'Break',exact:true}).click();
	await buckets.getByRole('button',{name:'Craft / Development',exact:true}).click();
	await expect(buckets.getByRole('button',{name:'Break',exact:true})).toHaveAttribute('aria-pressed','false');
	await dialog.getByRole('button',{name:'Save review'}).click();
	await expect(page.getByRole('link',{name:/Companion/})).toContainText('happiness 8.0');
	const split=page.getByRole('list',{name:'Time buckets'});
	await expect(split.getByRole('listitem').filter({hasText:'Sleep / Necessary'})).toBeVisible();
	await expect(split.getByRole('listitem').filter({hasText:'Craft / Development'})).toBeVisible();
	await expect(split.getByRole('listitem').filter({hasText:'No bucket'})).toHaveCount(0);
	await row.click();
	await expect(dialog.getByRole('group',{name:'Time bucket'}).getByRole('button',{name:'Craft / Development',exact:true})).toHaveAttribute('aria-pressed','true');
	await expect(dialog.getByRole('group',{name:'Meaning'}).getByRole('button',{name:'7',exact:true})).toHaveAttribute('aria-pressed','true');
	await dialog.getByText('Split or delete the original entry').click();
	await dialog.getByLabel('Split point').fill('08:20');
	await dialog.getByRole('button',{name:'Split into two'}).click();
	await expect(page.getByRole('button',{name:/08:20 08:40 Reading/})).toBeVisible();
	// Closing the sheet goes back in history; reloading before that lands aborts the reload
	await expect(dialog).toHaveCount(0);
	await page.reload();
	await expect(page.getByRole('heading',{name:'Logs',exact:true})).toBeVisible();
	await page.getByLabel('Log date').fill(date);
	await expect(page.getByRole('button',{name:/08:00 08:20 Reading/})).toBeVisible();
	expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
});

test('gap filling, task links and step-size switching',async({page},info)=>{
	const date=info.project.name==='mobile'?'2026-11-08':'2026-11-09';
	await page.goto('/');
	await expect(page.getByTestId('quick-add')).toBeVisible();
	const title='Study notes-'+info.project.name;
	const parent=await (await page.request.post('/api/tasks',{data:{title:'Study project-'+info.project.name}})).json();
	const task=await (await page.request.post('/api/tasks',{data:{title,status:'delayed',parent_id:parent.id}})).json();
	await page.request.post('/api/time/entries',{data:[
		{date,start_min:0,duration_min:40,title:'Breakfast',category_id:'maintenance'},
		{date,start_min:60,duration_min:40,title:'Walk',category_id:'untiered'}
	]});
	await page.reload();
	await page.getByRole('link',{name:'Logs'}).click();
	await page.getByLabel('Log date').fill(date);
	await page.getByRole('button',{name:/00:40 01:00 Unfilled slot/}).click();
	await page.getByRole('button',{name:'Merge into "Breakfast"'}).click();
	await expect(page.getByRole('button',{name:/00:00 01:00 Breakfast/})).toBeVisible();
	await page.getByRole('button',{name:'Log a stretch',exact:true}).click();
	const sheet=page.getByRole('dialog');
	await sheet.getByRole('button',{name:'30 min',exact:true}).click();
	await sheet.getByRole('button',{name:/Mind \/ Growth/}).click();
	await sheet.getByRole('button',{name:'Linked task',exact:true}).click();
	await sheet.getByRole('searchbox',{name:'Search tasks'}).fill(parent.title);
	await sheet.getByRole('button',{name:new RegExp(title)}).click();
	await expect(sheet.getByLabel('Event name')).toHaveValue(title);
	await sheet.getByLabel('Event name').fill('Reviewed chapter three');
	await sheet.getByRole('button',{name:'Next',exact:true}).click();
	await sheet.getByRole('button',{name:'Save',exact:true}).click();
	await expect(sheet.getByLabel('Start time')).toHaveValue('02:10');
	await sheet.getByRole('button',{name:'Close'}).click();
	const rows=await (await page.request.get('/api/time/entries?date='+date)).json();
	expect(rows.at(-1)).toMatchObject({duration_min:30,happiness:null,title:'Reviewed chapter three',task_id:task.id});
	await page.getByRole('button',{name:/Reviewed chapter three/}).click();
	const review=page.getByRole('dialog',{name:'Review time block'});
	await review.getByRole('button',{name:title,exact:true}).click();
	const linked=page.getByRole('dialog',{name:'Subtask details'});
	await expect(linked.getByLabel('Task title')).toHaveValue(title);
	await linked.getByRole('button',{name:'Close',exact:true}).click();
	await review.getByRole('button',{name:'Change linked task'}).click();
	await review.getByRole('searchbox',{name:'Search tasks'}).fill(parent.title);
	await review.getByRole('button',{name:new RegExp('^'+parent.title+' To do$')}).click();
	await expect(review.getByLabel('Event name')).toHaveValue('Reviewed chapter three');
	await review.getByRole('button',{name:'Save review'}).click();
	await expect.poll(async () => (await (await page.request.get('/api/time/entries?date='+date)).json()).at(-1).task_id).toBe(parent.id);
	await page.getByRole('link',{name:'Settings',exact:true}).first().click();
	await page.getByLabel('Step size').selectOption('15');
	await page.getByRole('button',{name:'Save time settings'}).click();
	await expect(page.getByText('Time settings saved')).toBeVisible();
	await page.getByRole('link',{name:'Logs',exact:true}).click();
	await page.getByLabel('Log date').fill(date);
	await page.getByRole('button',{name:'Log a stretch',exact:true}).click();
	await expect(sheet.getByRole('button',{name:'45 min',exact:true})).toBeVisible();
	await expect(sheet.getByRole('button',{name:'40 min',exact:true})).toHaveCount(0);
	await sheet.getByRole('button',{name:'Close'}).click();
	await page.request.put('/api/time/settings',{data:{unit_min:10,sleep:Array(7).fill({start:1350,end:480})}});
});

test('skipped gaps: occupy the timeline, stay out of stats, can be restored',async({page},info)=>{
	const date=info.project.name==='mobile'?'2026-11-10':'2026-11-12';
	await page.goto('/');
	await expect(page.getByTestId('quick-add')).toBeVisible();
	await page.request.post('/api/time/entries',{data:{date,start_min:0,duration_min:60,title:'Reading',category_id:'untiered'}});
	await page.goto('/logs?date='+date);
	await page.getByRole('button',{name:'Log a stretch',exact:true}).click();
	const sheet=page.getByRole('dialog');
	await sheet.getByRole('button',{name:'2 h',exact:true}).click();
	await sheet.getByRole('button',{name:'Time',exact:true}).click();
	await sheet.getByRole('button',{name:'Skip this span'}).click();
	await expect(sheet).toHaveCount(0);
	const row=page.getByRole('button',{name:/01:00 03:00 Skipped/});
	await expect(row).toBeVisible();
	const stats=await (await page.request.get(`/api/time/stats?from=${date}&to=${date}`)).json();
	expect(stats.total_min).toBe(60);
	await row.click();
	await page.getByRole('dialog').getByRole('button',{name:'Restore to unfilled'}).click();
	await expect(page.getByRole('button',{name:/01:00 24:00 Unfilled slot/})).toBeVisible();

	await page.getByRole('button',{name:'Log a stretch',exact:true}).click();
	await sheet.getByLabel('Start time').fill('23:50');
	await sheet.getByLabel('End time').fill('00:10');
	await sheet.getByRole('button',{name:'Skip this span'}).click();
	await expect(page.getByRole('button',{name:/23:50 24:00 Skipped/})).toBeVisible();
	await page.getByRole('button',{name:'Next day'}).click();
	await expect(page.getByRole('button',{name:/00:00 00:10 Skipped/})).toBeVisible();
});

test('tag filter lists tagged entries across dates and opens the chosen day',async({page},info)=>{
	const mobile=info.project.name==='mobile';
	const [older,newer]=mobile?['2026-07-01','2026-07-03']:['2026-07-05','2026-07-07'];
	const name='Filter tag '+info.project.name;
	const tag=await (await page.request.post('/api/time/tags',{data:{name,description:''}})).json() as {id:string};
	const entries=await page.request.post('/api/time/entries',{data:[
		{date:older,start_min:60,duration_min:30,title:'Older tagged',category_id:'untiered',tags:[tag.id]},
		{date:newer,start_min:120,duration_min:30,title:'Newer tagged',category_id:'untiered',tags:[tag.id]},
		{date:newer,start_min:300,duration_min:30,title:'Untagged',category_id:'untiered'}
	]});
	expect(entries.ok()).toBe(true);
	await page.goto('/logs?date='+newer);
	await expect(page.getByRole('button',{name:/Untagged/})).toBeVisible();
	await page.getByLabel('Filter by tag').selectOption(tag.id);
	const list=page.getByRole('region',{name:'Tagged entries'});
	await expect(list.getByRole('heading',{level:3})).toHaveText([newer,older]);
	await expect(list.getByRole('button',{name:/Newer tagged/})).toBeVisible();
	await expect(list.getByRole('button',{name:/Untagged/})).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp('tag='+tag.id));
	await page.reload();
	await expect(list.getByRole('button',{name:/01:00 01:30 Older tagged/})).toBeVisible();
	await list.getByRole('button',{name:'Clear tag filter'}).click();
	await expect(list).toHaveCount(0);
	await expect(page).not.toHaveURL(/tag=/);
	await page.goto('/logs?tag='+tag.id);
	await list.getByRole('button',{name:/Older tagged/}).click();
	await expect(list).toHaveCount(0);
	await expect(page.getByLabel('Log date')).toHaveValue(older);
	await expect(page.getByRole('button',{name:/01:00 01:30 Older tagged/})).toBeVisible();
	await expect(page).not.toHaveURL(/tag=/);
});

test('per-weekday sleep: tick days in settings, fill by weekday, popup on days with no sleep',async({page},info)=>{
	const mobile=info.project.name==='mobile';
	// Mondays and Tuesdays in November 2026
	const monday=mobile?'2026-11-16':'2026-11-23', tuesday=mobile?'2026-11-17':'2026-11-24';
	await page.goto('/');
	await page.request.put('/api/time/settings',{data:{unit_min:10,sleep:Array(7).fill(null)}});
	await page.goto('/settings');
	const week=page.locator('.week');
	await expect(week.getByRole('button',{name:/Mon–Sun No sleep set/})).toBeVisible();
	await page.getByLabel('Bedtime',{exact:true}).fill('23:00');
	await page.getByLabel('Wake time',{exact:true}).fill('07:00');
	await page.getByLabel('Monday',{exact:true}).check();
	await page.getByRole('button',{name:'Save time settings'}).click();
	await expect(page.getByText('Time settings saved')).toBeVisible();
	await expect(week.getByRole('button',{name:/^Mon 23:00 → 07:00/})).toBeVisible();
	await expect(week.getByRole('button',{name:/Tue–Sun No sleep set/})).toBeVisible();
	// Reopening shows the saved days ticked
	await page.reload();
	await expect(page.getByLabel('Monday',{exact:true})).toBeChecked();
	await expect(page.getByLabel('Tuesday',{exact:true})).not.toBeChecked();
	await expect(page.getByLabel('Bedtime',{exact:true})).toHaveValue('23:00');

	await page.goto('/logs?date='+monday);
	await page.getByRole('button',{name:'Fill in sleep'}).click();
	await expect(page.getByRole('button',{name:/00:00 07:00 Sleep/})).toBeVisible();
	await page.goto('/logs?date='+tuesday);
	await page.getByRole('button',{name:'Fill in sleep'}).click();
	const popup=page.getByRole('dialog',{name:'No sleep times set'});
	await expect(popup.getByText('Set sleep times for Tuesdays in Settings first.')).toBeVisible();
	await popup.getByRole('link',{name:'Edit settings'}).click();
	await expect(page).toHaveURL(/\/settings$/);
	await expect(page.getByRole('dialog')).toHaveCount(0);

	// Clicking a row loads it into the form; clearing removes sleep from the ticked days
	await page.locator('.week').getByRole('button',{name:/^Mon 23:00/}).click();
	await page.getByRole('button',{name:'Clear ticked days'}).click();
	await expect(page.getByText('Sleep cleared for the ticked days')).toBeVisible();
	await expect(page.locator('.week').getByRole('button',{name:/Mon–Sun No sleep set/})).toBeVisible();
	await page.request.put('/api/time/settings',{data:{unit_min:10,sleep:Array(7).fill({start:1350,end:480})}});
});

test('review ranges: day, last 7 and 30 days, custom interval and single day',async({page},info)=>{
	const mobile=info.project.name==='mobile';
	const day=(base:string,n:number)=>new Date(Date.parse(base)+n*86400000).toISOString().slice(0,10);
	const end=mobile?'2026-04-30':'2026-05-31', near=day(end,-3), far=day(end,-20);
	const created=await page.request.post('/api/time/entries',{data:[
		{date:far,start_min:60,duration_min:30,title:'Far peak',category_id:'untiered',happiness:9},
		{date:near,start_min:60,duration_min:30,title:'Near dip',category_id:'untiered',happiness:2},
		{date:end,start_min:60,duration_min:30,title:'End day',category_id:'untiered',happiness:5}
	]});
	expect(created.ok()).toBe(true);
	await page.goto('/logs?view=review&date='+end);
	const summary=page.getByRole('region',{name:'Review summary'});
	await expect(summary).toContainText('End day');
	await expect(summary).not.toContainText('Near dip');

	await page.getByRole('button',{name:'Last 7 days'}).click();
	await expect(summary).toContainText('Near dip');
	await expect(summary).not.toContainText('Far peak');
	await expect(page.getByText(/· 7 days$/)).toBeVisible();

	await page.getByRole('button',{name:'Last 30 days'}).click();
	await expect(summary).toContainText('Far peak');
	await expect(page).toHaveURL(/span=month/);

	// Custom starts from the range on screen, as an interval
	await page.getByRole('button',{name:'Custom'}).click();
	await expect(page).toHaveURL(new RegExp('span=custom&from='+day(end,-29)));
	await expect(page.getByRole('button',{name:'Interval'})).toHaveAttribute('aria-pressed','true');
	await page.getByLabel('From',{exact:true}).fill(day(far,1));
	await expect(summary).not.toContainText('Far peak');
	await expect(summary).toContainText('Near dip');
	await page.getByLabel('To',{exact:true}).fill(day(near,-1));
	await expect(summary).toContainText('No time logged yet');
	await expect(page.getByLabel('Log date')).toHaveValue(day(near,-1));

	// Single day: one picker; the timeline and stats follow it, and the choice survives a reload
	await page.getByRole('button',{name:'Day',exact:true}).click();
	await page.getByLabel('Day',{exact:true}).fill(far);
	await expect(summary).toContainText('Far peak');
	await expect(summary).not.toContainText('Near dip');
	await expect(page).toHaveURL(new RegExp('span=custom&from='+far));
	await page.reload();
	await expect(page.getByRole('button',{name:'Custom'})).toHaveAttribute('aria-pressed','true');
	await expect(page.getByRole('button',{name:'Day',exact:true})).toHaveAttribute('aria-pressed','true');
	await expect(page.getByRole('button',{name:/01:00 01:30 Far peak/})).toBeVisible();

	// A range lists day rows instead of entries; a row opens that day's review with its progress
	await page.getByRole('button',{name:'Last 30 days'}).click();
	await expect(page.getByRole('region',{name:'Entry-by-entry review'})).toHaveCount(0);
	const label=new Intl.DateTimeFormat('en-US',{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'}).format(new Date(far)).replace(',','');
	await summary.getByRole('list',{name:'Days'}).getByRole('button',{name:new RegExp('^'+label+':')}).click();
	await expect(page.getByRole('button',{name:'Day summary'})).toHaveAttribute('aria-pressed','true');
	const entriesList=page.getByRole('region',{name:'Entry-by-entry review'});
	await expect(entriesList).toContainText('0 of 1 reviewed');
	await entriesList.getByRole('button',{name:/Next unreviewed/}).click();
	await expect(page.getByRole('dialog',{name:'Review time block'})).toBeVisible();
});
