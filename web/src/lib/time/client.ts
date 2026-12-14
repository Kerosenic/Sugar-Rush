import { req } from '#lib/api.ts';
import { invalidateJournal } from './storage.ts';

/** A time bucket an entry may pick (at most one, in Review); user-editable in Settings */
export interface Bucket { id: string; name: string; color: string }
export interface Category {
	id: string; name: string; color: string; titles: string[];
	/** Built-in categories: cannot be deleted (only reset); system = 'Skipped', hidden from the editor and quick capture */
	builtin: boolean; system: boolean; archived: boolean;
	/** Task tier this category follows: name and color are the tier's */
	tier?: number;
}
export type CategoryInput = Pick<Category, 'name' | 'color' | 'titles'> & { archived?: boolean };
export interface SleepWindow { start: number; end: number }
/** `sleep` holds one entry per weekday, Monday first; null = no sleep set for that day */
export interface Prefs { unit_min: number; sleep: (SleepWindow | null)[] }
export const WEEKDAYS = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
export const WEEKDAY_NAMES = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
/** Index into `Prefs.sleep` (Monday = 0) for a YYYY-MM-DD date */
export const weekday = (date: string) => (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7;
export interface Tag { id: string; name: string; description: string; archived?: boolean }
export type TagUsage = Record<string, number>;
export interface Config { today: string; time_zone?: string; settings: Prefs; categories: Category[]; buckets: Bucket[]; tags: Tag[]; tag_usage?: TagUsage }
const byName = new Intl.Collator('zh-CN', { numeric: true });
export const compareTagNames = (a: Tag, b: Tag) => byName.compare(a.name, b.name);
export const matchesTag = (tag: Tag, query: string) => [tag.name, tag.description].some(text => text.toLowerCase().includes(query));
export interface Entry {
	id: string; date: string; start_min: number; duration_min: number; category_id: string; title: string;
	task_id: string | null; happiness: number | null;
	/** Time bucket this entry counts toward; null = none */
	bucket: string | null;
	meaning: number | null; tags: string[]; note: string; reviewed_at: string | null;
	created_at: string; updated_at: string;
	source_ref?: string | null;
}
export type NewEntry = Pick<Entry, 'date' | 'start_min' | 'duration_min' | 'title' | 'category_id'> & Partial<Pick<Entry, 'task_id' | 'bucket' | 'happiness' | 'meaning' | 'tags' | 'note'>>;
export interface TagPage { entries: Entry[]; next_before: string | null }
type Point = Pick<Entry,'id'|'title'|'date'|'meaning'> & { happiness:number };
/** Time and time-weighted average scores (null when nothing is rated); `rated` = entries with a happiness score */
export interface Scores { minutes: number; count: number; rated: number; happiness: number | null; meaning: number | null }
export type Block = Pick<Entry,'id'|'start_min'|'duration_min'|'title'|'category_id'> & { bucket: string };
export interface Summary {
	/** Per-bucket minutes; `bucket` keys elsewhere use '' for time with no bucket */
	buckets: (Bucket & { minutes: number })[]; unbucketed_min: number; total_min: number; days: number;
	skipped_min: number; entries: number; reviewed: number;
	rated_min: number; happiness: number | null; meaning: number | null;
	highest:Point|null; lowest:Point|null; high:Point[]; low:Point[]; points:Point[];
	/** Every tag used in the range, most time first; `average` = time-weighted happiness */
	tags:(Tag & Scores & { average:number|null })[];
	daily: { date: string; off: boolean; blocks: Block[] }[];
	hours: { minutes: number; happiness: number | null; buckets: Record<string, number>; categories: Record<string, number> }[];
	grid: { happiness: number; meaning: number; minutes: number; count: number; entries: Pick<Entry,'id'|'date'|'start_min'|'duration_min'|'title'>[] }[];
	activities: (Scores & { title: string; category_id: string })[];
	activity_count: number;
	categories: (Scores & { id: string })[];
}
function changedDates<T>(value: T, dates: string[], tagUsage = false): T {
	if (dates.length) invalidateJournal({type:'dates',dates:[...new Set(dates)],tagUsage});
	return value;
}
const hasTags = (e: Entry) => e.tags.length > 0;
const sameTags = (a: Entry, b: Entry) => a.tags.length === b.tags.length && a.tags.every(id => b.tags.includes(id));
function changedEntries(entries: Entry[]) {
	return changedDates(entries,entries.map((e) => e.date),entries.some(hasTags));
}
function changedConfig<T>(value: T): T {
	invalidateJournal({ type: 'config' });
	return value;
}

// Primary colors and buckets change what the stats mean (deleting a bucket clears it from entries): invalidate cached days and summaries too
function changedStats<T>(value: T): T {
	invalidateJournal({ type: 'config', summaries: true });
	return value;
}

export const time = {
	config: () => req<Config>('GET','/time/config'),
	entries: (date:string) => req<Entry[]>('GET','/time/entries?date='+date),
	/** Entries carrying a tag across all dates, newest first; pages hold whole days */
	byTag: (tag:string, before?:string|null) => req<TagPage>('GET','/time/entries?tag='+encodeURIComponent(tag)+(before ? '&before='+before : '')),
	stats: (from:string,to:string) => req<Summary>('GET','/time/stats?from='+from+'&to='+to),
	suggestions: (id:string) => req<string[]>('GET','/time/suggestions?category_id='+encodeURIComponent(id)),
	patch: (e:Entry, data:Partial<Entry>) => req<Entry>('PATCH','/time/entries/'+e.id,data,e.updated_at)
		.then((updated) => changedDates(updated,[e.date,updated.date],!sameTags(updated,e))),
	split: (e:Entry, at:number) => req<Entry[]>('POST','/time/entries/'+e.id+'/split',{split_at_min:at},e.updated_at).then(changedEntries),
	remove: (e:Entry) => req<void>('DELETE','/time/entries/'+e.id,undefined,e.updated_at).then(() => changedDates(undefined,[e.date],hasTags(e))),
	sleep: (date:string) => req<Entry[]>('POST','/time/sleep/apply?date='+date).then(changedEntries),
	prefs: (p:Prefs) => req<Prefs>('PUT','/time/settings',p).then(changedConfig),
	tag: (name:string) => req<Tag>('POST','/time/tags',{ name,description:'' }).then(changedConfig),
	createTag: (name: string, description: string) =>
		req<Tag>('POST','/time/tags',{ name,description,create_only:true }).then(changedConfig),
	addCategory: (c:CategoryInput) => req<Category>('POST','/time/categories',c).then(changedStats),
	saveCategory: (id:string,c:CategoryInput) => req<Category>('PUT','/time/categories/'+id,c).then(changedStats),
	removeCategory: (id:string) => req<{category:Category|null}>('DELETE','/time/categories/'+id).then(changedStats),
	addBucket: (name:string,color?:string) => req<Bucket>('POST','/time/buckets',{name,color}).then(changedStats),
	saveBucket: (id:string,name:string,color:string) => req<Bucket>('PUT','/time/buckets/'+encodeURIComponent(id),{name,color}).then(changedStats),
	removeBucket: (id:string) => req<void>('DELETE','/time/buckets/'+encodeURIComponent(id)).then(changedStats),
	editTag: (tag:Tag,name:string,description:string,archived:boolean) => req<void>('PATCH','/time/tags/'+tag.id,{name,description,archived})
		.then(() => invalidateJournal({type:'config',summaries:true}))
};
export const clock = (m:number) => [Math.floor(m/60),m%60].map((v) => String(v).padStart(2,'0')).join(':');
export function minute(value:string) {
	if (!/^\d\d:\d\d$/.test(value)) return NaN;
	const [h,m] = value.split(':').map(Number);
	return h*60+m;
}
export const duration = (m:number) => {
	const h = Math.floor(m/60), rest = Math.round(m%60);
	return h ? h+'h'+(rest ? ' '+rest+'m' : '') : rest+'m';
};
export const shiftDay = (date:string,n:number) => new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
/** Skipped: occupies the timeline but enters no statistics (same-named category in the server model.ts) */
export const SKIPPED = 'skipped';
export const skipped = (e?: Entry) => e?.category_id === SKIPPED;
export interface Slot { start:number; end:number; entry?:Entry }
export function timeline(entries:Entry[]): Slot[] {
	const slots:Slot[] = [];
	let cursor = 0;
	for (const entry of entries) {
		if (cursor < entry.start_min) slots.push({start:cursor,end:entry.start_min});
		cursor = entry.start_min+entry.duration_min;
		slots.push({start:entry.start_min,end:cursor,entry});
	}
	if (cursor < 1440) slots.push({start:cursor,end:1440});
	return slots;
}
/** Sleep blocks from the sleep schedule (or quick capture) */
export const isSleep = (e: Entry) => e.category_id === 'maintenance' && e.title === 'Sleep';
export function nextGap(slots:Slot[]) {
	const gaps = slots.filter((s) => !s.entry);
	const latest = slots.filter((s) => s.entry && !isSleep(s.entry))
		.sort((a,b) => b.entry!.created_at.localeCompare(a.entry!.created_at))[0];
	return (latest && gaps.find((s) => s.start >= latest.end)) ?? gaps[0];
}
/** An entry is drawn in its category's color */
export function entryColor(entry:Entry,categories:Category[]) {
	return categories.find((c) => c.id === entry.category_id)?.color ?? '#9CA3AF';
}
/** Palette offered for time bucket colors (same order the server seeds them in) */
export const BUCKET_COLORS = ['#E86A58','#8D99AE','#82AC89','#4A90E2','#F5B74F','#A38AC4','#5BB5B0','#E57FA8','#C9A27E','#EB9654'];
/** Chart color for time with no bucket */
export const NO_BUCKET_COLOR = 'var(--faint)';
/** Bucket id that marks time as lost (stolen / distracted); its blocks get a warning edge */
export const STOLEN_BUCKET = 'stolen';
/** Whether an entry's time counts as lost (stolen / distracted) */
export const isStolen = (entry:Entry) => entry.bucket === STOLEN_BUCKET;
