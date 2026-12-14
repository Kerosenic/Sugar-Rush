// Offline days: calendar days (YYYY-MM-DD, business timezone) the user called off. Their completions are left out of the
// jar, logs and every stat, and the streak passes over them. Server-synced, cached locally so the jar renders at once.
import { api, errorText } from './api.ts';
import { invalidateJournal } from './time/storage.ts';
import { toast } from './toast.svelte.ts';

const K_OFF = 'candy-offline-days';

function read(): string[] {
	try {
		const v = JSON.parse(localStorage.getItem(K_OFF) ?? 'null');
		if (Array.isArray(v) && v.every((d) => typeof d === 'string')) return v;
	} catch {
		// Fall through to none
	}
	return [];
}

class OfflineDays {
	// Client-only app (ssr = false), so the cache can be read up front
	days = $state<string[]>(read());
	set = $derived(new Set(this.days));

	private store(days: string[]) {
		this.days = [...days].sort();
		try {
			localStorage.setItem(K_OFF, JSON.stringify(this.days));
		} catch {
			// Cache only; the server copy is the source of truth
		}
	}

	has(day: string) {
		return this.set.has(day);
	}

	/** Show the cached days at once, then refresh from the server (silent when offline) */
	async refresh() {
		try {
			this.store((await api.offlineDays()).days);
		} catch {
			// No connection: keep the cache
		}
	}

	/** Flip a day between offline and online; resolves true once the server agreed (journal summaries are then stale) */
	async toggle(day: string) {
		const before = this.days;
		const off = !this.set.has(day);
		this.store(off ? [...before, day] : before.filter((d) => d !== day));
		try {
			const r = await (off ? api.setDayOffline(day) : api.setDayOnline(day));
			this.store(r.days);
			invalidateJournal({ type: 'config', summaries: true });
			return true;
		} catch (e) {
			this.store(before);
			toast.show(errorText(e));
			return false;
		}
	}

	/** Forget the local cache (after a backup restore); the next refresh reloads it */
	reset() {
		this.days = [];
		try {
			localStorage.removeItem(K_OFF);
		} catch {
			// Nothing cached
		}
	}
}

export const offlineDays = new OfflineDays();
