import { ApiError, req } from '#lib/api.ts';
import { shiftDay, type Entry, type NewEntry } from './client.ts';
import { capturePrefix, invalidateJournal } from './storage.ts';

interface Capture { key: string; input: NewEntry; at: string; error?: string }

// Both halves use the existing atomic batch API and keep the same source references on retry.
// Captures queued by builds before the tag merge may carry `people`/`location`: send them as `tags`.
// The IDs are kept as-is; a tag that no longer exists is rejected by the server like any other invalid entry.
function upgrade(input: NewEntry & { people?: string[]; location?: string | null; tags?: string[] }): NewEntry & { tags?: string[] } {
	const { people, location, ...rest } = input;
	if (people === undefined && location === undefined) return input;
	const tags = [...new Set([...(rest.tags ?? []), ...(people ?? []), ...(location ? [location] : [])])];
	return tags.length ? { ...rest, tags } : rest;
}

function parts({ key, input: raw }: Capture) {
	const input = upgrade(raw);
	const first = Math.min(input.duration_min, 1440 - input.start_min);
	const rows = [{ ...input, duration_min: first, source_ref: key }];
	if (first < input.duration_min) rows.push({ ...input, date: shiftDay(input.date, 1), start_min: 0,
		duration_min: input.duration_min - first, source_ref: key + '-next' });
	return rows;
}

function preview(item: Capture): Entry[] {
	return parts(item).map(part => ({ bucket: null, happiness: null, task_id: null, custom_weights: null, meaning: null,
		elements: [], tags: [], note: '', reviewed_at: null, ...part,
		id: part.source_ref, created_at: item.at, updated_at: item.at }));
}

class CaptureOutbox {
	items = $state.raw<Capture[]>([]);
	rows = $derived(this.items.filter(item => !item.error).flatMap(preview));
	failures = $derived(this.items.filter(item => item.error));
	private running = false;
	private active = false;

	private read() {
		this.items = Object.keys(localStorage).filter(key => key.startsWith(capturePrefix))
			.map(key => { try { return JSON.parse(localStorage.getItem(key)!) as Capture; } catch { return null; } })
			.filter((item): item is Capture => !!item)
			.sort((a,b) => a.at.localeCompare(b.at));
	}

	add(input: NewEntry, key = crypto.randomUUID()) {
		const item = { input, key, at: new Date().toISOString() };
		try { localStorage.setItem(capturePrefix + key, JSON.stringify(item)); }
		catch { throw new Error('Device storage is full or unavailable; this entry was not saved'); }
		this.read();
		void this.flush();
		return preview(item);
	}

	retry(item: Capture) {
		localStorage.setItem(capturePrefix + item.key, JSON.stringify({ ...item, error: undefined }));
		this.read();
		void this.flush();
	}

	discard(item: Capture) {
		localStorage.removeItem(capturePrefix + item.key);
		this.read();
	}

	private async flush() {
		if (this.running || !this.active || !navigator.onLine) return;
		this.running = true;
		try {
			while (this.active && navigator.onLine) {
				const item = this.items.find(row => !row.error);
				if (!item) break;
				const key = capturePrefix + item.key;
				try {
					const entries = await req<Entry[]>('POST', '/time/entries', parts(item));
					if (localStorage.getItem(key)) {
						invalidateJournal({ type: 'confirmed', entries });
						localStorage.removeItem(key);
					}
				} catch (err) {
					if (!(err instanceof ApiError) || !err.status || err.status === 401 || err.status === 408 || err.status === 429 || err.status >= 500) break;
					if (localStorage.getItem(key)) {
						localStorage.setItem(key, JSON.stringify({ ...item, error: err.message || 'The server rejected this entry' }));
						invalidateJournal({ type: 'dates', dates: parts(item).map(entry => entry.date) });
					}
				}
				this.read();
			}
		} finally { this.running = false; }
	}

	start() {
		this.active = true;
		const resume = () => { this.read(); void this.flush(); };
		const changed = (event: StorageEvent) => {
			if (event.key === 'journal-change-v1' || event.key?.startsWith(capturePrefix)) resume();
		};
		const local = () => resume();
		const visible = () => { if (!document.hidden) resume(); };
		window.addEventListener('storage', changed);
		window.addEventListener('journal-change-v1', local);
		window.addEventListener('online', resume);
		document.addEventListener('visibilitychange', visible);
		const timer = setInterval(resume, 30_000);
		resume();
		return () => {
			this.active = false;
			clearInterval(timer);
			window.removeEventListener('storage', changed);
			window.removeEventListener('journal-change-v1', local);
			window.removeEventListener('online', resume);
			document.removeEventListener('visibilitychange', visible);
		};
	}
}

export const outbox = new CaptureOutbox();
