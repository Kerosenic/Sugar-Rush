import { test, expect } from '@playwright/test';

// Logs and Done are hidden by default; these tests navigate through them
test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => { if (localStorage.getItem('candy-nav-hidden') === null) localStorage.setItem('candy-nav-hidden', '[]'); });
});

test('consecutive time entries, sleep, review tags and atomic split',async({page},info)=>{
	const mobile=info.project.name==='mobile';
	const date=mobile?'2026-11-03':'2026-11-04';
	await page.goto('/');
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
		await dialog.getByRole('button',{name:'8',exact:true}).click();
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
	await dialog.getByRole('group',{name:'Meaning'}).getByRole('button',{name:'Meaningful'}).click();
	await dialog.getByLabel('One-line detail').fill('Remember this one');
	await dialog.getByRole('button',{name:'Save review'}).click();
	await expect(page.getByText(/avg 8.0 pts/)).toBeVisible();
	await row.click();
	await dialog.getByText('Split or delete the original entry').click();
	await dialog.getByLabel('Split point').fill('08:20');
	await dialog.getByRole('button',{name:'Split into two'}).click();
	await expect(page.getByRole('button',{name:/08:20 08:40 Reading/})).toBeVisible();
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
		{date,start_min:60,duration_min:40,title:'Walk',category_id:'body'}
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
	await sheet.getByRole('button',{name:'Skip rating and save'}).click();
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
	await page.request.put('/api/time/settings',{data:{unit_min:10,sleep_start:1350,sleep_end:480}});
});

test('skipped gaps: occupy the timeline, stay out of stats, can be restored',async({page},info)=>{
	const date=info.project.name==='mobile'?'2026-11-10':'2026-11-12';
	await page.goto('/');
	await expect(page.getByTestId('quick-add')).toBeVisible();
	await page.request.post('/api/time/entries',{data:{date,start_min:0,duration_min:60,title:'Reading',category_id:'growth'}});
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
		{date:older,start_min:60,duration_min:30,title:'Older tagged',category_id:'growth',tags:[tag.id]},
		{date:newer,start_min:120,duration_min:30,title:'Newer tagged',category_id:'growth',tags:[tag.id]},
		{date:newer,start_min:300,duration_min:30,title:'Untagged',category_id:'growth'}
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
