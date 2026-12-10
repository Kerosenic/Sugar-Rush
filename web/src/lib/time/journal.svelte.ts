import { ApiError, errorText } from '#lib/api.ts';
import { cachedConfig, cachedDay, loadConfig, loadDay } from './cache.ts';
import { shiftDay, type Config, type Entry, type Summary } from './client.ts';
import { outbox } from './outbox.svelte.ts';
import { mergeEntries } from './storage.ts';

export type JournalMode = 'capture' | 'review';

export function calendarDate(value: string | null) {
	if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
	const timestamp = Date.parse(value);
	return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? value : '';
}

// The mounted view owns its request generations. Its confirmed cache is shared across visits.
export class Journal {
	config = $state.raw<Config | null>(null);
	private confirmed = $state.raw<Entry[] | null>(null);
	rows = $derived.by(() => {
		const base = this.confirmed ?? [];
		const local = outbox.rows.filter(e => e.date === this.date && !base.some(row => row.source_ref === e.source_ref));
		return this.confirmed || local.length ? mergeEntries(base, local) : null;
	});
	summary = $state.raw<Summary | null>(null);
	date = $state('');
	mode = $state<JournalMode>('capture');
	week = $state(false);
	offline = $state(false);
	refreshing = $state(false);
	error = $state('');
	from = $derived(this.week && this.mode === 'review' && this.date ? shiftDay(this.date, -6) : this.date);

	private rowDate = '';
	private summaryKey = '';
	private request = 0;
	private configRequest = 0;
	private hasExplicitDate = false;
	private mounted = false;

	start(url: URL) {
		this.mounted = true;
		this.offline = !navigator.onLine;
		this.config = cachedConfig();
		this.mode = url.searchParams.get('view') === 'review' ? 'review' : 'capture';
		this.week = url.searchParams.get('span') === 'week' && this.mode === 'review';
		const date = calendarDate(url.searchParams.get('date'));
		this.hasExplicitDate = Boolean(date);
		this.date = date || this.config?.today || '';
		void this.reload();
	}

	stop() {
		this.mounted = false;
		this.configRequest++;
		this.request++;
	}

	clear() {
		this.configRequest++;
		this.request++;
		this.config = this.confirmed = this.summary = null;
		this.rowDate = this.summaryKey = this.error = '';
		this.refreshing = false;
	}

	select(date: string) {
		this.hasExplicitDate = true;
		this.date = date;
	}

	private failed(e: unknown) {
		if (e instanceof ApiError && e.status === 401) this.clear();
		if (e instanceof ApiError && !e.status) this.offline = true;
		else this.error = errorText(e);
	}

	accept(entries: Entry[]) {
		const added = entries.filter(e => e.date === this.date);
		if (added.length) this.confirmed = mergeEntries(this.confirmed ?? [], added);
		if (entries.some(e => e.date >= this.from && e.date <= this.date)) void this.refresh();
	}

	async reload() {
		const configRequest = ++this.configRequest;
		const priorDate = this.date;
		const pendingDay = priorDate ? this.refresh() : Promise.resolve(false);
		if (navigator.onLine) {
			try {
				const config = await loadConfig();
				if (!this.mounted || this.configRequest !== configRequest) return;
				if (config) {
					this.config = config;
					if (!this.date || !this.hasExplicitDate) this.date = config.today;
				}
			} catch (e) {
				if (this.mounted && configRequest === this.configRequest) this.failed(e);
			}
		}
		if (this.mounted && this.date && priorDate !== this.date && !this.hasExplicitDate) await this.refresh();
		await pendingDay;
	}

	async refresh() {
		const { date, from } = this;
		if (!date || !this.mounted) return false;
		const request = ++this.request;
		const key = date + '/' + from;
		const changedDay = this.rowDate !== date;
		const changedRange = this.summaryKey !== key;
		if (changedDay || changedRange || !this.rows || !this.summary) {
			const cached = cachedDay(date, from);
			if (changedDay || !this.confirmed) this.confirmed = (cached ?? cachedDay(date))?.entries ?? null;
			if (changedRange || !this.summary) this.summary = cached?.stats ?? null;
			this.rowDate = date;
			this.summaryKey = key;
		}
		this.error = '';
		this.refreshing = navigator.onLine;
		if (!navigator.onLine) { this.offline = true; return false; }
		try {
			const result = await loadDay(date, from);
			if (!result || request !== this.request || !this.mounted) return false;
			this.confirmed = result.entries;
			this.summary = result.stats;
			this.offline = false;
			return true;
		} catch (e) {
			if (request === this.request && this.mounted) this.failed(e);
			return false;
		} finally {
			if (request === this.request) this.refreshing = false;
		}
	}
}
