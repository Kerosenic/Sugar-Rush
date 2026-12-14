import type { Config, Entry, Summary } from './client.ts';

export type JournalChange =
	| { type: 'dates'; dates: string[]; tagUsage?: boolean }
	| { type: 'confirmed'; entries: Entry[] }
	| { type: 'config'; summaries?: boolean }
	| { type: 'reset' }
	| { type: 'logout'; expired?: boolean };

export interface DaySnapshot { entries: Entry[]; stats: Summary }

// v2: entries carry `tags` instead of `people`/`location`; v5: entries carry a time `bucket`.
// Snapshots from older versions are dropped, not migrated.
// v6: summaries gained bucket colors, day rows, hour profile, score grid and activities
const PREFIX = 'candy-time-v6:';
const LEGACY_PREFIXES = ['candy-time-v1:', 'candy-time-v2:', 'candy-time-v3:', 'candy-time-v4:', 'candy-time-v5:'];
export const configKey = PREFIX + 'config';
const SIGNAL = 'journal-change-v1';
export const capturePrefix = 'candy-capture:';
const SESSION = 'journal-session-v1';
const LIMIT = 24;
// localStorage uses UTF-16. Keep room for Sugar Rush's offline task queue.
const CHAR_BUDGET = 512 * 1024;
// In-flight loads per key. A newer load (or an invalidation) supersedes the older one.
const pending = new Map<string, { token: symbol; result: Promise<unknown> }>();
export const dayKey = (date: string, from: string) => PREFIX + from + '/' + date;

try {
	for (const key of Object.keys(localStorage)) if (LEGACY_PREFIXES.some((p) => key.startsWith(p))) localStorage.removeItem(key);
} catch { /* Storage is optional. */ }

function keys(): string[] {
	return Object.keys(localStorage).filter((key) => key.startsWith(PREFIX));
}

function read<T>(key: string): { at: number; value: T } | null {
	try {
		const item = JSON.parse(localStorage.getItem(key) ?? 'null');
		return item && Number.isFinite(item.at) && item.value ? item : null;
	} catch {
		return null;
	}
}

function write<T>(key: string, value: T, at: number) {
	try {
		if ((read(key)?.at ?? 0) > at) return;
		const data = JSON.stringify({ at, value });
		if (data.length > CHAR_BUDGET) { localStorage.removeItem(key); return; }
		const others = keys().filter((k) => k !== key).map((k) => {
			const raw = localStorage.getItem(k) ?? '';
			return { key: k, size: raw.length, at: read(k)?.at ?? 0 };
		}).sort((a,b) => b.at - a.at);
		let size = data.length;
		let days = key === configKey ? 0 : 1;
		for (const row of others.filter((r) => r.key === configKey)) size += row.size;
		for (const row of others.filter((r) => r.key !== configKey)) {
			if (days >= LIMIT || size + row.size > CHAR_BUDGET) localStorage.removeItem(row.key);
			else { days++; size += row.size; }
		}
		if (size <= CHAR_BUDGET) localStorage.setItem(key,data);
		else localStorage.removeItem(key);
	} catch {
		// Reading the current response still works when browser storage is unavailable.
	}
}

export function cachedConfig(): Config | null {
	const value = read<Config>(configKey)?.value;
	// Configs cached before per-weekday sleep lack `settings.sleep`: refetch instead
	if (!value || !Array.isArray(value.settings?.sleep) || !Array.isArray(value.categories) || !Array.isArray(value.tags)) return null;
	if (value.time_zone) {
		try {
			const today = new Intl.DateTimeFormat('en-CA', { timeZone: value.time_zone, year:'numeric',month:'2-digit',day:'2-digit' }).format(new Date());
			return { ...value, today };
		} catch { return null; }
	}
	return value;
}

export function cachedDay(date: string, from = date): DaySnapshot | null {
	const value = read<DaySnapshot>(dayKey(date,from))?.value;
	return value?.stats && Array.isArray(value.entries) ? value : null;
}

function marker(key: string) {
	try { return localStorage.getItem(key); } catch { return null; }
}

function affects(key: string, change: JournalChange): boolean {
	if (change.type === 'config') return key === configKey || !!change.summaries;
	if (change.type !== 'dates' && change.type !== 'confirmed') return true;
	if (key === configKey) return change.type === 'dates' && !!change.tagUsage;
	const [from,to] = key.slice(PREFIX.length).split('/');
	const dates = change.type === 'dates' ? change.dates : change.entries.map(e => e.date);
	return dates.some((date) => date >= from && date <= to);
}

function cancel(change: JournalChange) {
	for (const key of pending.keys()) if (affects(key,change)) pending.delete(key);
}

export function loadSnapshot<T>(key: string, fetchValue: () => Promise<T>): Promise<T | null> {
	const token = Symbol();
	const session = marker(SESSION);
	const at = performance.timeOrigin + performance.now();
	// Several views may reload the same key at once (e.g. every Settings section after a config change).
	// A superseded load resolves with the newer load's result, so no caller is left with stale data;
	// one cancelled by an invalidation with no newer load resolves to null.
	const superseded = (): Promise<T | null> | null => {
		if (marker(SESSION) !== session) return Promise.resolve(null);
		const current = pending.get(key);
		if (current?.token === token) return null;
		return (current?.result ?? Promise.resolve(null)) as Promise<T | null>;
	};
	const result = (async () => {
		try {
			const value = await fetchValue();
			const newer = superseded();
			if (newer) return newer;
			write(key,value,at);
			return value;
		} catch (error) {
			// A 401 clears the cache inside req(); the active page must still handle that error.
			if (error instanceof Error && 'status' in error && error.status === 401) throw error;
			const newer = superseded();
			if (newer) return newer;
			throw error;
		} finally {
			if (pending.get(key)?.token === token) pending.delete(key);
		}
	})();
	pending.set(key,{ token, result });
	return result;
}

export function invalidateJournal(change: JournalChange) {
	cancel(change);
	try {
		for (const key of keys()) {
			if (!affects(key,change)) continue;
			if (change.type === 'confirmed') {
				const day = read<DaySnapshot>(key)?.value;
				const date = key.split('/').at(-1);
				if (day) write(key, { ...day, entries: mergeEntries(day.entries, change.entries.filter(e => e.date === date)) }, performance.timeOrigin + performance.now());
			} else localStorage.removeItem(key);
		}
		if (change.type === 'reset' || (change.type === 'logout' && !change.expired)) {
			for (const key of Object.keys(localStorage)) if (key.startsWith(capturePrefix)) localStorage.removeItem(key);
		}
		const nonce = crypto.randomUUID();
		if (change.type === 'reset' || change.type === 'logout') localStorage.setItem(SESSION,nonce);
		localStorage.setItem(SIGNAL,JSON.stringify({ ...change, nonce }));
	} catch { /* Storage is optional for online use. */ }
	window.dispatchEvent(new CustomEvent<JournalChange>(SIGNAL, { detail: change }));
}

export function mergeEntries(base: Entry[], added: Entry[]) {
	const rows = new Map(base.map(e => [e.id, e]));
	for (const e of added) rows.set(e.id, e);
	return [...rows.values()].sort((a,b) => a.start_min - b.start_min);
}

export function watchJournal(listener: (change: JournalChange) => void) {
	const receive = (event: StorageEvent) => {
		if (event.key !== SIGNAL || !event.newValue) return;
		let change: JournalChange;
		try { change = JSON.parse(event.newValue); } catch { return; }
		if (!change || !['dates','confirmed','config','reset','logout'].includes(change.type)) return;
		if (change.type === 'dates' && !Array.isArray(change.dates)) return;
		if (change.type === 'confirmed' && !Array.isArray(change.entries)) return;
		cancel(change);
		listener(change);
	};
	window.addEventListener('storage',receive);
	const local = (event: Event) => {
		const change = (event as CustomEvent<JournalChange>).detail;
		if (change) listener(change);
	};
	window.addEventListener(SIGNAL,local);
	return () => { window.removeEventListener('storage',receive); window.removeEventListener(SIGNAL,local); };
}
