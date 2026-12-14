// Backend client (endpoints in docs/01-prd.md)
import { invalidateJournal } from './time/storage.ts';

export type Status = 'todo' | 'doing' | 'done' | 'cancelled' | 'delayed';
/** Flag ids are user-defined strings */
export type Flag = string | null;

export interface TierDef { id: number; name: string; color: string; pos: number }
export interface FlagDef { id: string; name: string; color: string; pos: number }
export interface TaxonomyDef { tiers: TierDef[]; flags: FlagDef[] }

export interface Task {
	id: string;
	parent_id: string | null;
	pos: number;
	title: string;
	status: Status;
	tier: number | null;
	flag: Flag;
	note: string | null;
	source: string | null;
	source_ref: string | null;
	created_at: string;
	updated_at: string;
	completed_at: string | null;
	deleted_at: string | null;
	/** Game mode points override (top-level tasks); null uses the tier value or the default */
	points: number | null;
	rev: number;
}

/** Syncable fields (mirrors the server-side fieldsSchema) */
export type Fields = Partial<Pick<Task, 'parent_id' | 'pos' | 'title' | 'status' | 'tier' | 'flag' | 'note' | 'source' | 'source_ref' | 'created_at' | 'completed_at' | 'deleted_at' | 'points'>>;
export interface Change { id: string; updated_at: string; fields: Fields }
export interface SyncResult { rev: number; tasks: Task[] }

export interface Candy { id: string; title: string; tier: number | null; subs: number; completed_at: string; /** Completed subtask: drawn as a smaller candy (client-side only) */ sub?: boolean }
/** Rainbow jar entry: a live link to a completed main task, kept until the user removes it */
export interface Favorite { task_id: string; added_at: string }
export interface Favorites { favorites: Favorite[]; max: number }

export interface Stats {
	today: string;
	total: number;
	today_done: number;
	week_done: number;
	streak: number;
	by_tier: Record<string, number>;
	heat: Record<string, number>;
	candies: Candy[];
	timeline: { id: string; title: string; tier: number | null; parent_id: string | null; completed_at: string }[];
}

export class ApiError extends Error {
	constructor(public status: number, public code: string, message: string) { super(message); }
}

export async function req<T>(method: string, path: string, body?: unknown, expected?: string): Promise<T> {
	const res = await fetch('/api' + path, {
		method,
		credentials: 'same-origin',
		headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(expected ? { 'If-Match':expected } : {}) },
		body: body === undefined ? undefined : JSON.stringify(body)
	}).catch(() => { throw new ApiError(0, 'NETWORK', 'Cannot reach the server, check your connection and retry'); });
	if (!res.ok) {
		const j = await res.json().catch(() => null);
		throw new ApiError(res.status, j?.error?.code ?? 'HTTP', j?.error?.message ?? res.statusText);
	}
	return (res.status === 204 ? undefined : await res.json()) as T;
}

export const api = {
	pull: (since: number) => req<SyncResult>('GET', '/sync?since=' + since),
	push: (since: number, changes: Change[]) => req<SyncResult>('POST', '/sync', { since, changes }),
	stats: () => req<Stats>('GET', '/stats'),
	favorites: () => req<Favorites>('GET', '/favorites'),
	remember: (id: string, added_at?: string) => req<Favorites>('PUT', `/favorites/${encodeURIComponent(id)}`, added_at ? { added_at } : undefined),
	forget: (id: string) => req<Favorites>('DELETE', `/favorites/${encodeURIComponent(id)}`),
	offlineDays: () => req<{ days: string[] }>('GET', '/offline-days'),
	setDayOffline: (day: string) => req<{ days: string[] }>('PUT', `/offline-days/${day}`),
	setDayOnline: (day: string) => req<{ days: string[] }>('DELETE', `/offline-days/${day}`),
	taxonomy: () => req<TaxonomyDef>('GET', '/taxonomy'),
	createTier: (b: { name: string; color: string; pos?: number }) => req<TaxonomyDef>('POST', '/taxonomy/tiers', b),
	updateTier: (id: number, b: { name: string; color: string; pos?: number }) => req<TaxonomyDef>('PUT', `/taxonomy/tiers/${id}`, b),
	removeTier: (id: number) => req<TaxonomyDef>('DELETE', `/taxonomy/tiers/${id}`),
	createFlag: (b: { name: string; color: string; pos?: number }) => req<TaxonomyDef>('POST', '/taxonomy/flags', b),
	updateFlag: (id: string, b: { name: string; color: string; pos?: number }) => req<TaxonomyDef>('PUT', `/taxonomy/flags/${encodeURIComponent(id)}`, b),
	removeFlag: (id: string) => req<TaxonomyDef>('DELETE', `/taxonomy/flags/${encodeURIComponent(id)}`),
	exportBackup: () => req<unknown>('GET', '/export'),
	importBackup: (b: unknown, dry: boolean) =>
		req<{ dry_run: boolean; incoming?: number; current?: number; imported?: number; time_entries?: number | null; game_events?: number }>('POST', '/import' + (dry ? '?dry_run=1' : ''), b)
			.then((result) => {
				if (!dry) invalidateJournal({ type:'reset' });
				return result;
			})
};

/** Uniform error text */
export function errorText(e: unknown): string {
	if (e instanceof ApiError) return e.message || 'Request failed';
	return (e as Error)?.message || 'Something went wrong, please retry';
}
