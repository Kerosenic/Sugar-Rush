import { expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { openDb, currentRev } from '../src/db.ts';
import type { Entry, Tag } from '../src/time/model.ts';
import type { summarize } from '../src/time/stats.ts';
import type { exportTime } from '../src/time/backup.ts';

type Backup = {version:number; tasks:unknown[]; time:ReturnType<typeof exportTime>};
async function read<T>(response:Promise<Response>|Response):Promise<T> {
	const res=await response;
	expect(res.ok).toBe(true);
	return await res.json() as T;
}

const day = '2026-12-06';
const night = { start: 1350, end: 480 };
const week = (w: { start: number; end: number } | null = night) => Array.from({ length: 7 }, () => w);
const block = { date:day, start_min:480, duration_min:40, title:'Reading', category_id:'growth' };
function api() {
	const db=openDb(':memory:'), app=createApp(db);
	const request=(method:string,path:string,data?:unknown,headers:Record<string,string>={}) =>
		app.request('/api'+path,{method,headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
	return { db,app,request };
}

it('batch adapters retry by source_ref, split midnight, and roll back on either day', async()=>{
	const {request,app}=api();
	expect((await app.request('/api/time/config')).status).toBe(200);
	const row={...block,start_min:1430,duration_min:30,source_ref:'external:lesson:1'};
	const first=await request('POST','/time/entries',[row]);
	expect(first.status).toBe(201);
	expect((await read<Entry[]>(first)).map(e=>[e.date,e.start_min,e.duration_min])).toEqual([[day,1430,10],['2026-12-07',0,20]]);
	expect((await request('POST','/time/entries',[row])).status).toBe(201);
	expect((await request('POST','/time/entries',[block,{...block,start_min:490}])).status).toBe(409);
	expect(await (await request('GET','/time/entries?date='+day)).json()).toHaveLength(1);
	expect((await request('POST','/time/entries',{...block,date:'2026-12-05',start_min:1435,duration_min:1440})).status).toBe(409);
	expect(await (await request('GET','/time/entries?date=2026-12-05')).json()).toEqual([]);
});

it('sleep fills only uncovered minutes and split preserves totals and review data',async()=>{
	const {request}=api();
	const [e]=await read<Entry[]>(request('POST','/time/entries',{...block,start_min:30,happiness:8,custom_weights:[.7,.3,0]}));
	expect((await request('PUT','/time/settings',{unit_min:10,sleep:week()})).status).toBe(200);
	const added=await read<Entry[]>(request('POST','/time/sleep/apply?date='+day));
	expect(added.map(s=>[s.start_min,s.duration_min])).toEqual([[0,30],[70,410],[1350,90]]);
	expect(await (await request('POST','/time/sleep/apply?date='+day)).json()).toEqual([]);
	const updated=await read<Entry>(request('PATCH','/time/entries/'+e.id,{note:'Review'}));
	expect(updated.happiness).toBe(8);
	expect((await request('PATCH','/time/entries/'+e.id,{title:'stale'},{'If-Match':'stale'})).status).toBe(409);
	expect((await request('POST','/time/entries/'+e.id+'/split',{split_at_min:70})).status).toBe(400);
	const pair=await read<Entry[]>(request('POST','/time/entries/'+e.id+'/split',{split_at_min:47}));
	expect(pair.map(v=>[v.start_min,v.duration_min,v.note])).toEqual([[30,17,'Review'],[47,23,'Review']]);
	expect((await request('PUT','/time/settings',{unit_min:15,sleep:week()})).status).toBe(200);
	const stats=await read<ReturnType<typeof summarize>>(request('GET','/time/stats?date='+day));
	expect(stats.total_min).toBe(570);expect(stats.buckets.sleep).toBe(530);expect(stats.spectrum[0]).toBeCloseTo(28);expect(stats.spectrum.slice(1)).toEqual([12,0]);
});

it('v1 preserves the journal, v2 restores it and invalid or previewed imports leave both modules intact',async()=>{
	const {db,request}=api();
	const tag=await read<Tag>(request('POST','/time/tags',{name:'Classmate',description:'Old name'}));
	await request('POST','/time/entries',{...block,tags:[tag.id],happiness:9});
	await request('PATCH','/time/tags/'+tag.id,{name:'Buddy',description:'New description'});
	await request('PUT','/time/settings',{unit_min:5,sleep:[{start:1345,end:475},null,null,null,null,null,{start:0,end:420}]});
	const v1={version:1,tasks:[{id:'legacy',title:'Legacy task',updated_at:'2026-12-03T08:00:00.000Z'}]};
	expect((await request('POST','/import',v1)).status).toBe(200);
	const data=await read<Backup>(request('GET','/export'));
	expect(data.version).toBe(3);expect(data.time.entries).toHaveLength(1);expect(data.time.tags[0].name).toBe('Buddy');
	const rev=currentRev(db);
	expect((await request('POST','/import?dry_run=1',data)).status).toBe(200);expect(currentRev(db)).toBe(rev);
	const broken=structuredClone(data);broken.tasks=[];broken.time.tags=[];
	expect((await request('POST','/import',broken)).status).toBe(400);
	expect(currentRev(db)).toBe(rev);
	expect((await read<Backup>(request('GET','/export'))).time).toEqual(data.time);
	expect((await read<{tasks:unknown[]}>(request('GET','/tasks'))).tasks).toHaveLength(1);
	const fresh=api();
	expect((await fresh.request('POST','/import',data)).status).toBe(200);
	expect((await read<Backup>(fresh.request('GET','/export'))).time).toEqual(data.time);
	expect((await read<ReturnType<typeof summarize>>(fresh.request('GET','/time/stats?date='+day))).tags[0]).toMatchObject({name:'Buddy',average:9,count:1});
});

it('skipped blocks fill the timeline but stay out of every statistic',async()=>{
	const {request}=api();
	await read(request('POST','/time/entries',block));
	await read(request('POST','/time/entries',{date:day,start_min:600,duration_min:120,title:'Skipped',category_id:'skipped',happiness:null}));
	expect(await (await request('GET','/time/entries?date='+day)).json()).toHaveLength(2);
	const stats=await read<ReturnType<typeof summarize>>(request('GET','/time/stats?date='+day));
	expect(stats.total_min).toBe(40);
	expect(stats.buckets.necessary).toBe(0);
	expect(stats.spectrum[0]).toBe(40);
});

it('categories: edit built-ins, create custom ones, protect used ones, and survive backups',async()=>{
	const {request}=api();
	type Cat={id:string;name:string;bucket:string;builtin:boolean;archived:boolean;weights:number[];titles:string[]};
	const cats=async()=>(await read<{categories:Cat[]}>(request('GET','/time/config'))).categories;
	const growth=(await cats()).find(c=>c.id==='growth')!;
	const edited=await read<Cat>(request('PUT','/time/categories/growth',{name:'Study',color:'#4A90E2',bucket:'necessary',titles:['Practice problems']}));
	expect(edited).toMatchObject({name:'Study',bucket:'necessary',titles:['Practice problems'],weights:[1,0,0],builtin:true});
	expect((await request('PUT','/time/categories/growth',{name:'Study',color:'#4A90E2',bucket:'necessary',titles:[],weights:[0,1,0]})).status).toBe(400);
	await read(request('POST','/time/entries',block));
	let stats=await read<ReturnType<typeof summarize>>(request('GET','/time/stats?date='+day));
	expect(stats.buckets.necessary).toBe(40);
	const reset=await read<{category:Cat}>(request('DELETE','/time/categories/growth'));
	expect(reset.category.name).toBe(growth.name);

	const custom=await read<Cat>(request('POST','/time/categories',{name:'Piano practice',color:'#123456',bucket:'discretionary',titles:['Scales'],weights:[0,0,1]}));
	expect(custom).toMatchObject({builtin:false,archived:false});
	expect((await cats()).at(-1)!.id).toBe('skipped');
	await read(request('POST','/time/entries',{...block,start_min:600,category_id:custom.id}));
	expect((await request('POST','/time/entries',{...block,start_min:700,category_id:'nope'})).status).toBe(400);
	stats=await read<ReturnType<typeof summarize>>(request('GET','/time/stats?date='+day));
	expect(stats.spectrum[2]).toBe(40);
	expect((await request('DELETE','/time/categories/'+custom.id)).status).toBe(409);
	await read(request('PUT','/time/categories/'+custom.id,{name:'Piano practice',color:'#123456',bucket:'discretionary',titles:[],archived:true}));
	expect((await cats()).find(c=>c.id===custom.id)).toMatchObject({archived:true,weights:[0,0,1]});

	const backup=await read<Backup>(request('GET','/export'));
	// The five original built-ins still archived by the v6 migration, plus the custom one
	expect(backup.time.categories).toHaveLength(6);
	const fresh=api();
	expect((await fresh.request('POST','/import',backup)).status).toBe(200);
	const restored=(await read<{categories:Cat[]}>(fresh.request('GET','/time/config'))).categories;
	expect(restored.find(c=>c.id===custom.id)).toMatchObject({name:'Piano practice',archived:true});
	const unused=await read<Cat>(request('POST','/time/categories',{name:'Temporary',color:'#654321',bucket:'necessary',titles:[]}));
	expect((await request('DELETE','/time/categories/'+unused.id)).status).toBe(200);
});

it('deletes built-in categories by archiving them, keeps their entries, and restores them on reset',async()=>{
	const {request}=api();
	type Cat={id:string;name:string;color:string;bucket:string;titles:string[];builtin:boolean;archived:boolean};
	const cats=async()=>(await read<{categories:Cat[]}>(request('GET','/time/config'))).categories;
	const archive=(c:Cat,archived=true)=>request('PUT','/time/categories/'+c.id,{name:c.name,color:c.color,bucket:c.bucket,titles:c.titles,archived});
	await read(request('POST','/time/entries',block));
	const growth=(await cats()).find(c=>c.id==='growth')!;
	expect(await read<Cat>(archive(growth))).toMatchObject({id:'growth',builtin:true,archived:true});
	expect((await cats()).find(c=>c.id==='growth')).toMatchObject({archived:true});
	expect((await request('POST','/time/entries',{...block,start_min:600})).status).toBe(201);

	const backup=await read<Backup>(request('GET','/export'));
	const fresh=api();
	expect((await fresh.request('POST','/import',backup)).status).toBe(200);
	expect((await read<{categories:Cat[]}>(fresh.request('GET','/time/config'))).categories.find(c=>c.id==='growth')).toMatchObject({archived:true});

	expect(await read<Cat>(archive(growth,false))).toMatchObject({archived:false});
	await read(archive(growth));
	expect((await read<{category:Cat}>(request('DELETE','/time/categories/growth'))).category).toMatchObject({archived:false});

	// The last usable category cannot be removed
	const active=(await cats()).filter(c=>!c.archived&&c.id!=='skipped');
	for (const c of active.slice(1)) await read(archive(c));
	expect((await archive(active[0])).status).toBe(400);
	const skipped={id:'skipped',name:'Skipped',color:'#D1D5DB',bucket:'necessary',titles:[],builtin:true,archived:false};
	expect((await archive(skipped)).status).toBe(404);
});

it('upgrades a v1 journal database in place',async()=>{
	const {db}=api();
	db.exec(`
		DROP TABLE time_category;
		ALTER TABLE time_entry DROP COLUMN task_id;
		ALTER TABLE time_tag DROP COLUMN archived;
		UPDATE meta SET value=1 WHERE key='time_schema';
	`);
	const { migrateTime } = await import('../src/time/model.ts');
	migrateTime(db);
	expect(db.prepare("SELECT value FROM meta WHERE key='time_schema'").get()!.value).toBe(6);
	// v6 archives the six original built-ins
	expect(db.prepare('SELECT COUNT(*) AS n FROM time_category').get()!.n).toBe(6);
	migrateTime(db);
});

it('migrates existing task IDs and keeps links independent of titles and backups', async () => {
	const { db, request } = api();
	db.exec(`
		ALTER TABLE time_entry DROP COLUMN task_id;
		ALTER TABLE time_tag DROP COLUMN archived;
		UPDATE meta SET value=2 WHERE key='time_schema';
	`);
	const { migrateTime, entryFields } = await import('../src/time/model.ts');
	const { date, start_min, duration_min, source_ref, ...data } = entryFields.parse({ ...block, task_id: 'old-task' });
	const stamp = '2026-12-06T00:00:00.000Z';
	const insert = db.prepare('INSERT INTO time_entry(id,date,start_min,duration_min,source_ref,data) VALUES(?,?,?,?,?,?)');
	insert.run('linked', date, start_min, duration_min, source_ref, JSON.stringify({ ...data, created_at: stamp, updated_at: stamp }));
	insert.run('unlinked', date, start_min + duration_min, duration_min, null, JSON.stringify({ ...data, task_id: undefined, created_at: stamp, updated_at: stamp }));
	migrateTime(db);
	expect(await read<Entry[]>(request('GET', '/time/entries?date=' + date))).toMatchObject([
		{ id: 'linked', title: block.title, task_id: 'old-task', updated_at: stamp },
		{ id: 'unlinked', title: block.title, task_id: null }
	]);
	const renamed = await read<Entry>(request('PATCH', '/time/entries/linked', { title: 'Standalone title' }));
	expect(renamed).toMatchObject({ title: 'Standalone title', task_id: 'old-task' });
	const backup = await read<Backup>(request('GET', '/export'));
	const fresh = api();
	expect((await fresh.request('POST', '/import', backup)).status).toBe(200);
	expect((await read<Backup>(fresh.request('GET', '/export'))).time.entries).toEqual(backup.time.entries);
	expect(await read<Entry>(request('PATCH', '/time/entries/linked', { task_id: null }))).toMatchObject({ title: 'Standalone title', task_id: null });
});

it('counts saved tag usage and retains references when archiving or restoring tags', async () => {
	const { request } = api();
	const person = await read<Tag>(request('POST', '/time/tags', { name: 'Buddy', description: '' }));
	const place = await read<Tag>(request('POST', '/time/tags', { name: 'Bookstore', description: '' }));
	const [entry] = await read<Entry[]>(request('POST', '/time/entries', { ...block, tags: [person.id, place.id] }));
	await read<Entry[]>(request('POST', '/time/entries', { ...block, start_min: 600, tags: [person.id] }));
	expect((await request('POST', '/time/entries', { ...block, start_min: 700, tags: ['missing'] })).status).toBe(400);
	expect((await request('POST', '/time/entries', { ...block, start_min: 700, people: [person.id] })).status).toBe(400);
	expect((await read<{ tag_usage: Record<string, number> }>(request('GET', '/time/config'))).tag_usage).toEqual({ [person.id]: 2, [place.id]: 1 });
	expect((await request('PATCH', '/time/tags/' + person.id, { name: person.name, description: '', archived: true })).status).toBe(204);
	// A legacy `kind` is ignored, and names are unique regardless of case
	expect((await request('POST', '/time/tags', { kind: 'person', name: 'BUDDY', description: '' })).status).toBe(409);
	expect(await read<Tag>(request('POST', '/time/tags', { kind: 'place', name: 'bookstore', description: '' }))).toEqual(place);
	expect((await request('PATCH', '/time/tags/' + place.id, { name: 'buddy', description: '' })).status).toBe(409);
	expect(await read<Entry>(request('PATCH', '/time/entries/' + entry.id, { note: 'Still editable' }))).toMatchObject({ tags: [person.id, place.id] });
	const backup = await read<Backup>(request('GET', '/export'));
	const fresh = api();
	expect((await fresh.request('POST', '/import', backup)).status).toBe(200);
	expect((await read<{ tags: Tag[] }>(fresh.request('GET', '/time/config'))).tags).toContainEqual({ ...person, archived: true });
	expect((await fresh.request('PATCH', '/time/tags/' + person.id, { name: person.name, description: '', archived: false })).status).toBe(204);
	expect((await read<{ tags: Tag[] }>(fresh.request('GET', '/time/config'))).tags).toContainEqual(person);
});

it('preserves entry-level mixes when editing or restoring categories', async () => {
	const { request } = api();
	const input = { name: 'Piano practice', color: '#123456', bucket: 'discretionary', titles: [], weights: [1, 0, 0] };
	const cat = await read<{ id: string }>(request('POST', '/time/categories', input));
	await read(request('POST', '/time/entries', { ...block, category_id: cat.id, custom_weights: [.5, .5, 0] }));
	expect((await request('PUT', '/time/categories/' + cat.id, { ...input, weights: [0, 0, 0] })).status).toBe(409);
	const backup = await read<Backup>(request('GET', '/export'));
	const fresh = api();
	expect((await fresh.request('POST', '/import', backup)).status).toBe(200);
	for (const categories of [[{ id: 'skipped', name: 'Override' }], [...backup.time.categories, ...backup.time.categories]]) {
		const invalid = { ...backup, time: { ...backup.time, categories } };
		expect((await fresh.request('POST', '/import', invalid)).status).toBe(400);
	}
	expect((await read<Backup>(fresh.request('GET', '/export'))).time).toEqual(backup.time);
});

const stamp = '2026-12-06T00:00:00.000Z';
// Entry data as stored before the tag merge (schema v3)
const legacyData = (people: string[], location: string | null) => ({ title: 'Old', category_id: 'growth', bucket: null, custom_weights: null,
	happiness: 7, meaning: null, elements: [], people, location, note: '', reviewed_at: null, created_at: stamp, updated_at: stamp });

it('v4 migration merges person and place tags by name and rewrites entry references', async () => {
	const { db, request } = api();
	db.exec(`
		DROP TABLE time_tag;
		CREATE TABLE time_tag (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL,
			archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)), UNIQUE(kind,name));
		INSERT INTO time_tag VALUES('p-home','person','Home','',1), ('l-home','place','home','Where I live',0), ('p-ann','person','Ann','',0), ('l-cafe','place','Cafe','',0);
		UPDATE meta SET value=3 WHERE key='time_schema';
	`);
	const insert = db.prepare('INSERT INTO time_entry(id,date,start_min,duration_min,source_ref,task_id,data) VALUES(?,?,?,?,NULL,NULL,?)');
	insert.run('both', day, 0, 30, JSON.stringify(legacyData(['p-home', 'p-ann'], 'l-home')));
	insert.run('place', day, 60, 30, JSON.stringify(legacyData([], 'l-cafe')));
	insert.run('none', day, 120, 30, JSON.stringify(legacyData([], null)));
	const { migrateTime } = await import('../src/time/model.ts');
	migrateTime(db);
	expect(db.prepare("SELECT value FROM meta WHERE key='time_schema'").get()!.value).toBe(6);
	const config = await read<{ tags: Tag[]; tag_usage: Record<string, number> }>(request('GET', '/time/config'));
	expect(config.tags).toEqual([
		{ id: 'p-ann', name: 'Ann', description: '', archived: false },
		{ id: 'l-cafe', name: 'Cafe', description: '', archived: false },
		{ id: 'p-home', name: 'Home', description: 'Where I live', archived: false }
	]);
	expect(config.tag_usage).toEqual({ 'p-home': 1, 'p-ann': 1, 'l-cafe': 1 });
	const rows = await read<Entry[]>(request('GET', '/time/entries?date=' + day));
	expect(rows.map(e => [e.id, e.tags])).toEqual([['both', ['p-home', 'p-ann']], ['place', ['l-cafe']], ['none', []]]);
	expect(rows.some(e => 'people' in e || 'location' in e)).toBe(false);
	expect((await request('POST', '/time/tags', { name: 'HOME', description: '', create_only: true })).status).toBe(409);
	expect(await read<Entry>(request('PATCH', '/time/entries/both', { note: 'Editable after migration' }))).toMatchObject({ tags: ['p-home', 'p-ann'] });
	migrateTime(db);
});

it('imports pre-merge backups by converting person/place tags', async () => {
	const { request } = api();
	const entry = (id: string, start_min: number, people: string[], location: string | null) =>
		({ id, date: day, start_min, duration_min: 30, source_ref: null, task_id: null, ...legacyData(people, location) });
	const legacy = {
		version: 2, tasks: [],
		time: {
			settings: { unit_min: 10, sleep_start: 1350, sleep_end: 480 },
			tags: [
				{ id: 'p-home', kind: 'person', name: 'Home', description: '', archived: true },
				{ id: 'l-home', kind: 'place', name: 'home', description: 'Where I live', archived: false },
				{ id: 'l-cafe', kind: 'place', name: 'Cafe', description: '', archived: false }
			],
			entries: [entry('both', 0, ['p-home'], 'l-home'), entry('place', 60, [], 'l-cafe'), entry('none', 120, [], null)]
		}
	};
	expect(await read<{ time_entries: number }>(request('POST', '/import?dry_run=1', legacy))).toMatchObject({ time_entries: 3 });
	expect((await request('POST', '/import', legacy)).status).toBe(200);
	const backup = await read<Backup>(request('GET', '/export'));
	expect(backup.time.tags).toEqual([
		{ id: 'l-cafe', name: 'Cafe', description: '', archived: false },
		{ id: 'p-home', name: 'Home', description: 'Where I live', archived: false }
	]);
	expect(backup.time.entries.map(e => [e.id, e.tags])).toEqual([['both', ['p-home']], ['place', ['l-cafe']], ['none', []]]);
	expect(backup.time.entries.some(e => 'people' in e || 'location' in e)).toBe(false);
	// Malformed legacy data is still rejected as a whole
	const broken = structuredClone(legacy);
	broken.time.tags[0].kind = 'thing';
	expect((await request('POST', '/import', broken)).status).toBe(400);
	expect((await read<Backup>(request('GET', '/export'))).time).toEqual(backup.time);
});

it('filters entries by tag across dates, newest first, in whole-day pages', async () => {
	const { request } = api();
	const tag = await read<Tag>(request('POST', '/time/tags', { name: 'Ann', description: '' }));
	const other = await read<Tag>(request('POST', '/time/tags', { name: 'Bob', description: '' }));
	type Page = { entries: Entry[]; next_before: string | null };
	const add = (date: string, start_min: number, tags: string[]) => read<Entry[]>(request('POST', '/time/entries', { ...block, date, start_min, tags }));
	await add('2026-12-01', 60, [tag.id]);
	await add('2026-12-03', 60, [tag.id, other.id]);
	await add('2026-12-03', 600, [tag.id]);
	await add('2026-12-03', 900, [other.id]);
	await add('2026-12-05', 120, [tag.id]);
	const page = (query: string) => read<Page>(request('GET', '/time/entries?tag=' + tag.id + query));
	const all = await page('');
	expect(all.entries.map(e => [e.date, e.start_min])).toEqual([['2026-12-05', 120], ['2026-12-03', 600], ['2026-12-03', 60], ['2026-12-01', 60]]);
	expect(all.next_before).toBeNull();
	// A page that would end mid-day is completed with the rest of that day
	const first = await page('&limit=2');
	expect(first.entries.map(e => [e.date, e.start_min])).toEqual([['2026-12-05', 120], ['2026-12-03', 600], ['2026-12-03', 60]]);
	expect(first.next_before).toBe('2026-12-03');
	expect(await page('&limit=2&before=' + first.next_before)).toEqual({ entries: [expect.objectContaining({ date: '2026-12-01', start_min: 60 })], next_before: null });
	const exact = await page('&limit=1&before=2026-12-05');
	expect(exact.entries.map(e => e.start_min)).toEqual([600, 60]);
	expect(exact.next_before).toBe('2026-12-03');
	expect(await read<Page>(request('GET', '/time/entries?tag=missing'))).toEqual({ entries: [], next_before: null });
	for (const q of ['&limit=0', '&limit=101', '&limit=x', '&before=2026-13-01']) expect((await request('GET', '/time/entries?tag=' + tag.id + q)).status).toBe(400);
	expect(await read<Entry[]>(request('GET', '/time/entries?date=2026-12-03'))).toHaveLength(3);
});

it('sleep follows the weekday of the date and refuses days with no sleep set', async () => {
	const { request } = api();
	const config = await read<{ settings: unknown }>(request('GET', '/time/config'));
	expect(config.settings).toEqual({ unit_min: 10, sleep: week(null) });
	// 2026-12-07 is a Monday, 2026-12-11 a Friday
	const fail = await request('POST', '/time/sleep/apply?date=2026-12-07');
	expect(fail.status).toBe(409);
	expect(((await fail.json()) as { error: { code: string } }).error.code).toBe('NO_SLEEP_SET');
	const sleep = [{ start: 1380, end: 420 }, null, null, null, { start: 60, end: 540 }, null, null];
	expect(await read(request('PUT', '/time/settings', { unit_min: 10, sleep }))).toEqual({ unit_min: 10, sleep });
	const monday = await read<Entry[]>(request('POST', '/time/sleep/apply?date=2026-12-07'));
	expect(monday.map(e => [e.start_min, e.duration_min])).toEqual([[0, 420], [1380, 60]]);
	const friday = await read<Entry[]>(request('POST', '/time/sleep/apply?date=2026-12-11'));
	expect(friday.map(e => [e.start_min, e.duration_min])).toEqual([[60, 480]]);
	expect((await request('POST', '/time/sleep/apply?date=2026-12-08')).status).toBe(409);
	for (const bad of [{ unit_min: 10, sleep: week().slice(1) }, { unit_min: 10, sleep: week({ start: 60, end: 60 }) }, { unit_min: 10, sleep_start: 1350, sleep_end: 480 }])
		expect((await request('PUT', '/time/settings', bad)).status).toBe(400);
});

it('v5 migration drops the single sleep window and old backups import with no sleep set', async () => {
	const { db, request } = api();
	db.exec(`
		DROP TABLE time_settings;
		CREATE TABLE time_settings (id INTEGER PRIMARY KEY CHECK(id=1), unit_min INTEGER NOT NULL, sleep_start INTEGER NOT NULL, sleep_end INTEGER NOT NULL);
		INSERT INTO time_settings VALUES(1,15,1350,480);
		UPDATE meta SET value=4 WHERE key='time_schema';
	`);
	const { migrateTime } = await import('../src/time/model.ts');
	migrateTime(db);
	expect((await read<{ settings: unknown }>(request('GET', '/time/config'))).settings).toEqual({ unit_min: 15, sleep: week(null) });
	await request('PUT', '/time/settings', { unit_min: 10, sleep: week() });
	const old = { version: 2, tasks: [], time: { settings: { unit_min: 5, sleep_start: 1350, sleep_end: 480 }, tags: [], entries: [] } };
	expect((await request('POST', '/import', old)).status).toBe(200);
	expect((await read<Backup>(request('GET', '/export'))).time.settings).toEqual({ unit_min: 5, sleep: week(null) });
});

it('categories follow task tiers: rename/recolor write through, the mix is editable, originals start archived',async()=>{
	const {request}=api();
	type Cat={id:string;name:string;color:string;bucket:string;titles:string[];weights:number[];builtin:boolean;archived:boolean;tier?:number};
	const cats=async()=>(await read<{categories:Cat[]}>(request('GET','/time/config'))).categories;
	const list=await cats();
	expect(list.slice(0,8).map(c=>c.id)).toEqual(['tier-1','tier-2','tier-3','tier-4','tier-5','tier-6','tier-7','tier-8']);
	expect(list[1]).toMatchObject({name:'ACADEMICS/WORK',tier:2,weights:[0,0,0],bucket:'discretionary',archived:false});
	expect(list.filter(c=>!c.archived&&!c.tier).map(c=>c.id)).toEqual(['maintenance','stolen','untiered','skipped']);
	expect(list.find(c=>c.id==='growth')).toMatchObject({archived:true});
	const saved=await read<Cat>(request('PUT','/time/categories/tier-2',{name:'Deep work',color:'#112233',bucket:'necessary',titles:['Essay'],weights:[1,0,0]}));
	expect(saved).toMatchObject({name:'Deep work',color:'#112233',bucket:'necessary',weights:[1,0,0],tier:2});
	const tiers=await read<{tiers:{id:number;name:string;color:string}[]}>(request('GET','/taxonomy'));
	expect(tiers.tiers.find(t=>t.id===2)).toMatchObject({name:'Deep work',color:'#112233'});
	expect((await request('PUT','/time/categories/tier-2',{name:'x'.repeat(25),color:'#112233',bucket:'necessary',titles:[]})).status).toBe(400);
	// Renaming the tier renames the category
	await read(request('PUT','/taxonomy/tiers/2',{name:'Work',color:'#445566'}));
	expect((await cats()).find(c=>c.id==='tier-2')).toMatchObject({name:'Work',color:'#445566',weights:[1,0,0]});
	await read(request('POST','/time/entries',{...block,category_id:'tier-2'}));
	// Reset keeps the tier's name, clears the stored settings; backups keep the settings, not the name
	await read(request('PUT','/time/categories/tier-3',{name:'CONNECTION',color:'#b3d4ff',bucket:'necessary',titles:[],weights:[0,1,0]}));
	expect((await read<{category:Cat}>(request('DELETE','/time/categories/tier-3'))).category).toMatchObject({name:'CONNECTION',weights:[0,0,0],bucket:'discretionary'});
	const backup=await read<Backup>(request('GET','/export'));
	const fresh=api();
	expect((await fresh.request('POST','/import',backup)).status).toBe(200);
	expect((await read<{categories:Cat[]}>(fresh.request('GET','/time/config'))).categories.find(c=>c.id==='tier-2')).toMatchObject({name:'Work',weights:[1,0,0],bucket:'necessary'});
});
