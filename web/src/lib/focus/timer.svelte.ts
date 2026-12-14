// Focus timer state: pomodoro + stopwatch. Everything is persisted in localStorage so a reload resumes the run,
// and elapsed time is always derived from the wall clock (Date.now()), never from counting ticks.
// Finished runs (focus, Work stopwatch, and breaks) go to a local outbox that is pushed to /api/focus/sessions; the server
// also writes each one into the time journal. Runs use task tiers; picking a top-level task makes its tier the run's tier.
// Crafts are journal tags, kept selected from run to run.
// With game mode on, short/long breaks and Break-mode stopwatch runs use bought free time (see docs/01-prd.md, Game mode).
import { ApiError, errorText } from '#lib/api.ts';
import { gameStore } from '#lib/game/game.svelte.ts';
import { askNotify, audio, chime, notify, prefs, ring } from './alarm.ts';
import { store } from '#lib/store.svelte.ts';
import { invalidateJournal } from '#lib/time/storage.ts';
import { DEFAULT_SETTINGS, focus, journalTime, type FocusConfig, type FocusSession, type FocusSettings, type FocusStats, type Totals } from './client.ts';

export type Mode = 'focus' | 'short' | 'long' | 'stopwatch';
export interface TimerState {
	mode: Mode;
	/** Task tier picked by hand (a picked task's own tier wins) */
	tierId: number | null;
	/** Open top-level task the time goes to */
	taskId: string | null;
	/** Crafts: journal tag ids, kept from run to run */
	tags: string[];
	/** Epoch ms of the current running stretch, null while paused */
	startedAt: number | null;
	/** Time banked from earlier stretches of this run */
	accumulatedMs: number;
	running: boolean;
	/** Completed focus runs in the current cycle */
	cycle: number;
	/** Epoch ms when this run first started (session start time) */
	runStart: number | null;
	/** Stopwatch counts work (recorded) or a break (never recorded) */
	swKind: 'work' | 'break';
	/** Leading part of this break that is free (a short break after a focus that ran to 0) */
	freeMs: number;
	/** This run uses bought free time */
	paid: boolean;
	/** Billable time already spent from the bank in this run (whole seconds) */
	committedMs: number;
	/** Run id for spend event ids (use_<runId>_<seq>) */
	runId: string | null;
	seq: number;
	/** Paused because bought free time ran out (shows the buy prompt) */
	outOfBank: boolean;
}
interface Pending { session: FocusSession; error?: string }

export const MIN_RECORD_SEC = 60;
/** Largest single spend event the server accepts */
const MAX_SPEND_SEC = 86400;
export const MODES: { id: Mode; label: string }[] = [
	{ id: 'focus', label: 'Focus' }, { id: 'short', label: 'Short' }, { id: 'long', label: 'Long' }, { id: 'stopwatch', label: 'Stopwatch' }
];
const K_TIMER = 'candy-focus-timer';
const K_CONFIG = 'candy-focus-config';
const K_OUTBOX = 'candy-focus-outbox';
const FALLBACK_TZ = 'Asia/Shanghai';

/** Paid-break fields of a fresh run */
const FRESH = { paid: false, committedMs: 0, runId: null, seq: 0, outOfBank: false } satisfies Partial<TimerState>;
const IDLE: TimerState = { mode: 'focus', tierId: null, taskId: null, tags: [], startedAt: null, accumulatedMs: 0, running: false, cycle: 0, runStart: null, swKind: 'work', freeMs: 0, ...FRESH };

/** Typed timer minutes: whole minutes 1..180, as "45" or "45:00"; anything else is null */
export function parseMinutes(raw: string): number | null {
	const m = /^\s*(\d{1,3})(?::00?)?\s*$/.exec(raw);
	if (!m) return null;
	const n = Number(m[1]);
	return n >= 1 && n <= 180 ? n : null;
}

/** Fields that stop and clear the current run */
const STOPPED = { running: false, startedAt: null, accumulatedMs: 0, runStart: null, freeMs: 0, ...FRESH } satisfies Partial<TimerState>;

const elapsedAt = (t: TimerState, at: number) => t.accumulatedMs + (t.running && t.startedAt !== null ? Math.max(0, at - t.startedAt) : 0);

function load<T>(key: string, fallback: T): T {
	try {
		const raw = localStorage.getItem(key);
		return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
	} catch { return fallback; }
}
function loadList<T>(key: string): T[] {
	try {
		const v = JSON.parse(localStorage.getItem(key) ?? '[]');
		return Array.isArray(v) ? v : [];
	} catch { return []; }
}
function save(key: string, value: unknown) {
	try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Quota: in-memory state still works */ }
}

/** Timer state saved by older versions: timer-tier ids were strings */
function loadTimer(): TimerState {
	const t = load<TimerState>(K_TIMER, IDLE);
	return {
		...t, tierId: typeof t.tierId === 'number' ? t.tierId : null, taskId: typeof t.taskId === 'string' ? t.taskId : null,
		tags: Array.isArray(t.tags) ? t.tags.filter((x) => typeof x === 'string') : []
	};
}
/** Outbox items queued by older versions carry a timer-tier id string: send them untiered */
function loadOutbox(): Pending[] {
	return loadList<Pending>(K_OUTBOX).map((p) => typeof p.session.tier_id === 'string' || !Array.isArray(p.session.tags)
		? { ...p, session: { ...p.session, tier_id: null, task_id: p.session.task_id ?? null, tags: [] } } : p);
}
const nextDay = (date: string) => new Date(Date.parse(date + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);

/** Monday..Sunday of the week containing a YYYY-MM-DD date */
export function weekOf(date: string): string[] {
	const d = new Date(date + 'T00:00:00Z');
	const offset = (d.getUTCDay() + 6) % 7;
	return Array.from({ length: 7 }, (_, i) => new Date(d.getTime() + (i - offset) * 86400000).toISOString().slice(0, 10));
}

class FocusStore {
	settings = $state<FocusSettings>(DEFAULT_SETTINGS);
	timeZone = $state(FALLBACK_TZ);
	timer = $state<TimerState>(IDLE);
	outbox = $state<Pending[]>([]);
	/** Sessions the server accepted, kept until a game snapshot requested after that includes their work points */
	sent = $state<{ session: FocusSession; sent_at: number }[]>([]);
	stats = $state<FocusStats | null>(null);
	error = $state('');
	now = $state(Date.now());

	/** The picked task, while it is still an open top-level task */
	task = $derived.by(() => {
		const t = this.timer.taskId ? store.tasks[this.timer.taskId] : undefined;
		return t && !t.deleted_at && !t.parent_id && t.status !== 'done' && t.status !== 'cancelled' ? t : undefined;
	});
	/** The run's tier: the picked task's, else the one picked by hand */
	tierId = $derived(this.timer.taskId && store.tasks[this.timer.taskId] ? store.tasks[this.timer.taskId].tier : this.timer.tierId);
	elapsedMs = $derived(elapsedAt(this.timer, this.now));
	durationMs = $derived(this.timer.mode === 'stopwatch' ? 0 : this.minutesOf(this.timer.mode) * 60_000);
	today = $derived(journalTime(this.now, this.timeZone).date);
	isBreak = $derived(this.timer.mode === 'short' || this.timer.mode === 'long' || (this.timer.mode === 'stopwatch' && this.timer.swKind === 'break'));
	idle = $derived(!this.timer.running && this.timer.accumulatedMs === 0);
	/** This kind of run would use bought free time */
	paidKind = $derived(gameStore.enabled && this.isBreak);
	/** Paid time of this run not yet spent from the bank */
	billableMs = $derived(this.timer.paid ? Math.max(0, Math.max(0, this.elapsedMs - this.timer.freeMs) - this.timer.committedMs) : 0);
	bankLeftMs = $derived(Math.max(0, gameStore.bankSec * 1000 - this.billableMs));
	/** Still inside the free part of this break */
	inFree = $derived(this.timer.freeMs > 0 && this.elapsedMs < this.timer.freeMs);
	/** A paid break that cannot run: stopped, no bought time left and the free part used up */
	needsBank = $derived(this.paidKind && !this.timer.running && gameStore.bankSec <= 0 && this.elapsedMs >= this.timer.freeMs);
	failed = $derived(this.outbox.filter((p) => p.error));

	/** Server stats plus sessions still waiting in the outbox (so offline runs show up immediately) */
	view = $derived.by((): FocusStats | null => {
		const base = this.stats;
		if (!base) return null;
		const pending = this.outbox.filter((p) => !p.error && p.session.kind !== 'break').map((p) => p.session);
		if (!pending.length) return base;
		const week = weekOf(base.date);
		const add = (t: Totals, s: FocusSession) => {
			t.total_sec += s.duration_sec;
			if (s.date === base.date) t.today_sec += s.duration_sec;
			const i = week.indexOf(s.date);
			if (i >= 0) { t.week_sec += s.duration_sec; t.week_days[i] += s.duration_sec; }
		};
		const copy: FocusStats = $state.snapshot(base) as FocusStats;
		for (const s of pending) {
			// A tier missing from stats was deleted while offline: the server files it as untiered
			add((s.tier_id !== null ? copy.tiers.find((x) => x.id === s.tier_id) : undefined) ?? copy.untiered, s);
		}
		return copy;
	});

	private started = false;
	private flushing = false;
	/** Timer settings changed here and not yet confirmed by the server (survives reloads via the config cache) */
	private settingsPending = false;
	private settingsVersion = 0;

	private minutesOf(mode: Mode) {
		return mode === 'focus' ? this.settings.work_min : mode === 'short' ? this.settings.short_min : mode === 'long' ? this.settings.long_min : 0;
	}

	private persist() { save(K_TIMER, this.timer); }
	private set(patch: Partial<TimerState>) {
		this.timer = { ...this.timer, ...patch };
		this.persist();
	}

	private readLocal() {
		const cfg = load<Partial<FocusConfig> & { pending?: boolean }>(K_CONFIG, {});
		if (cfg.settings) this.settings = { ...DEFAULT_SETTINGS, ...cfg.settings };
		if (cfg.time_zone) this.timeZone = cfg.time_zone;
		this.settingsPending = !!cfg.pending;
		this.timer = loadTimer();
		this.outbox = loadOutbox();
	}
	private cacheConfig() {
		save(K_CONFIG, { settings: this.settings, time_zone: this.timeZone, pending: this.settingsPending });
	}

	/** Start ticking, load config/stats, resume the outbox. Returns the cleanup for onMount. */
	start() {
		if (typeof window === 'undefined' || this.started) return () => {};
		this.readLocal();
		this.started = true;
		this.now = Date.now();
		this.check(false);
		const tick = setInterval(() => { this.now = Date.now(); this.check(true); }, 250);
		const resume = () => { this.now = Date.now(); this.check(false); void this.flush(); void this.refreshStats(); };
		const visible = () => { if (!document.hidden) resume(); };
		const storage = (e: StorageEvent) => {
			if (e.key === K_TIMER) this.timer = loadTimer();
			if (e.key === K_OUTBOX) this.outbox = loadOutbox();
			if (e.key === K_CONFIG) this.readLocal();
		};
		const retry = setInterval(() => void this.flush(), 30_000);
		window.addEventListener('online', resume);
		window.addEventListener('storage', storage);
		document.addEventListener('visibilitychange', visible);
		void this.loadConfig().then(() => { this.check(false); void this.refreshStats(); });
		void this.flush();
		return () => {
			this.started = false;
			clearInterval(tick);
			clearInterval(retry);
			window.removeEventListener('online', resume);
			window.removeEventListener('storage', storage);
			document.removeEventListener('visibilitychange', visible);
		};
	}

	async loadConfig() {
		try {
			const c = await focus.config();
			// A typed duration still waiting for the server wins over the server copy
			if (!this.settingsPending) this.settings = c.settings;
			if (c.time_zone) this.timeZone = c.time_zone;
			this.cacheConfig();
			this.error = '';
			if (this.settingsPending) void this.pushSettings();
		} catch (e) {
			if (!(e instanceof ApiError) || e.status) this.error = errorText(e);
		}
	}

	async refreshStats() {
		try { this.stats = await focus.stats(this.today); } catch { /* Keep the last stats while offline */ }
	}

	/**
	 * Handle a countdown that reached zero or bought time that ran out, whichever came first
	 * (live = noticed by the ticking clock, so the alarm should sound). Both come from the wall clock,
	 * so a tab that slept still ends or bills the run at the exact moment.
	 */
	private check(live: boolean) {
		if (!this.timer.running) return;
		// Game settings not loaded (first load, or reset after an import): `enabled` is only the default, so leave billing alone
		if (gameStore.known) {
			if (this.timer.paid && !gameStore.enabled) {
				// Game mode turned off mid-break: bill what was used so far and stop draining
				this.commitUse(this.now);
				this.set({ paid: false });
			} else if (!this.timer.paid && this.paidKind) {
				// Game mode turned (back) on mid-break: drain from now on; time that ran unbilled is never billed later
				const t = this.timer;
				this.set({ paid: true, runId: t.runId ?? crypto.randomUUID(), committedMs: Math.max(t.committedMs, Math.max(0, elapsedAt(t, this.now) - t.freeMs)) });
			}
		}
		const t = this.timer;
		const start = t.startedAt ?? this.now;
		const end = t.mode === 'stopwatch' ? Infinity : start + (this.durationMs - t.accumulatedMs);
		const exhaustAt = t.paid && gameStore.snap ? start + gameStore.bankSec * 1000 + t.freeMs + t.committedMs - t.accumulatedMs : Infinity;
		if (end <= exhaustAt) {
			if (this.now >= end) this.complete(end, live || this.now - end < 60_000);
		} else if (this.now >= exhaustAt) {
			this.exhaust(exhaustAt, live || this.now - exhaustAt < 60_000);
		}
	}

	/** Bought time ran out at `at`: pause there, bill it, and ask to buy more or go back to work */
	private exhaust(at: number, alert: boolean) {
		this.commitUse(at);
		const t = this.timer;
		this.set({ running: false, startedAt: null, accumulatedMs: t.accumulatedMs + Math.max(0, at - (t.startedAt ?? at)), outOfBank: true });
		if (alert) {
			chime(prefs().volume);
			notify('Free time is up', 'Buy more free time or get back to work.');
		}
	}

	/** Spend the paid time used since the last commit (whole seconds; the id is fixed per run and step, so tabs cannot bill twice) */
	private commitUse(at = Date.now()) {
		const t = this.timer;
		if (!t.paid || !t.runId) return;
		const sec = Math.floor((Math.max(0, elapsedAt(t, at) - t.freeMs) - t.committedMs) / 1000);
		if (sec < 1) return;
		// One spend event holds at most a day: longer stretches (a tab that slept) go out in several steps
		let seq = t.seq;
		for (let left = sec; left > 0; left -= MAX_SPEND_SEC) gameStore.spend(`use_${t.runId}_${seq++}`, Math.min(left, MAX_SPEND_SEC), t.runId);
		this.set({ committedMs: t.committedMs + sec * 1000, seq });
	}

	private complete(end: number, alert: boolean) {
		this.commitUse(end);
		const t = this.timer;
		const wasFocus = t.mode === 'focus';
		// Ids derived from the phase end: tabs that complete the same phase at once record and bill it only once
		const phase = Math.round(end);
		this.record(t, Math.round(this.durationMs / 1000), `${wasFocus ? 'focus' : 'break'}_${phase}`);
		const cycle = wasFocus ? t.cycle + 1 : t.cycle;
		const next: Mode = wasFocus ? (cycle % this.settings.long_every === 0 ? 'long' : 'short') : 'focus';
		// Only a focus that ran out naturally earns a free short break, locked to the current short length
		const freeMs = wasFocus && next === 'short' ? this.settings.short_min * 60_000 : 0;
		const paid = gameStore.enabled && next !== 'focus';
		// Auto-start waits with the buy prompt when the next break needs bought time and there is none
		const blocked = this.settings.auto_start && paid && freeMs === 0 && gameStore.bankSec <= 0;
		const auto = this.settings.auto_start && !blocked;
		// Auto-start continues from the moment the previous phase ended, so time keeps adding up after a reload
		const startAt = auto ? Math.min(end, this.now) : null;
		this.set({
			mode: next, cycle: next === 'focus' && t.mode === 'long' ? 0 : cycle, accumulatedMs: 0, running: auto, startedAt: startAt, runStart: startAt,
			freeMs, ...FRESH, paid: auto && paid, runId: auto ? `auto_${phase}` : null, outOfBank: blocked
		});
		if (alert) {
			void ring();
			notify(wasFocus ? 'Focus complete' : 'Break over', wasFocus ? `Time for a ${next === 'long' ? 'long' : 'short'} break.` : 'Ready to focus again.');
		}
		if (auto) this.check(false);
	}

	/**
	 * Queue a session for the stats and the journal. Breaks are recorded too (the server logs them under the break
	 * tier), but never count as focus time or earn work points.
	 */
	private record(t: TimerState, durationSec: number, id: string = crypto.randomUUID()) {
		if (durationSec < 1 || t.runStart === null) return;
		const { date, minute } = journalTime(t.runStart, this.timeZone);
		const isBreak = t.mode === 'short' || t.mode === 'long' || (t.mode === 'stopwatch' && t.swKind === 'break');
		const task = t.taskId ? store.tasks[t.taskId] : undefined;
		const span = { date, start_min: minute, duration_sec: Math.min(86400, durationSec) };
		const session: FocusSession = isBreak
			? { id, kind: 'break', tier_id: null, task_id: null, tags: [], ...span }
			: { id, kind: t.mode === 'focus' ? 'focus' : 'stopwatch', tier_id: task ? task.tier : t.tierId, task_id: t.taskId, tags: [...t.tags], ...span };
		const outbox = loadOutbox();
		if (outbox.some((p) => p.session.id === id)) { this.outbox = outbox; return; }
		this.outbox = [...outbox, { session }];
		save(K_OUTBOX, this.outbox);
		void this.flush();
	}

	async flush() {
		if (this.flushing || typeof navigator === 'undefined' || !navigator.onLine) return;
		this.flushing = true;
		let sent = false;
		void this.pushSettings();
		try {
			while (navigator.onLine) {
				const item = this.outbox.find((p) => !p.error);
				if (!item) break;
				try {
					await focus.addSession(item.session);
					sent = true;
					// The server logged the run into the journal: refresh any open or cached day it touched
					invalidateJournal({ type: 'dates', dates: [item.session.date, nextDay(item.session.date)], tagUsage: true });
					this.sent = [...this.sent.filter((p) => p.sent_at > gameStore.snapAt), { session: item.session, sent_at: Date.now() }];
					this.outbox = loadOutbox().filter((p) => p.session.id !== item.session.id);
				} catch (err) {
					if (!(err instanceof ApiError) || !err.status || err.status === 401 || err.status === 408 || err.status === 429 || err.status >= 500) break;
					this.outbox = loadOutbox().map((p) => p.session.id === item.session.id ? { ...p, error: err.message || 'Rejected by the server' } : p);
				}
				save(K_OUTBOX, this.outbox);
			}
		} finally { this.flushing = false; }
		if (!sent) return;
		// Sessions earn work points on the server: lets the game balance reconcile
		window.dispatchEvent(new Event('candy-focus-flushed'));
		await this.refreshStats();
	}

	/** Send rejected sessions again (e.g. after the server was updated to a version that accepts them) */
	retryFailed() {
		this.outbox = this.outbox.map(({ error: _, ...p }) => p);
		save(K_OUTBOX, this.outbox);
		void this.flush();
	}

	discardFailed() {
		this.outbox = this.outbox.filter((p) => !p.error);
		save(K_OUTBOX, this.outbox);
	}

	// -- Controls

	play() {
		if (this.timer.running) return;
		if (this.needsBank) { this.set({ outOfBank: true }); return; }
		audio();
		askNotify();
		const now = Date.now();
		this.now = now;
		const t = this.timer;
		const paid = this.paidKind;
		// Time that ran unbilled (game mode was off) is never billed later
		const committedMs = paid && !t.paid ? Math.max(t.committedMs, Math.max(0, t.accumulatedMs - t.freeMs)) : t.committedMs;
		this.set({ running: true, startedAt: now, runStart: t.runStart ?? now, runId: t.runId ?? crypto.randomUUID(), paid, committedMs, outOfBank: false });
	}

	pause() {
		if (!this.timer.running) return;
		const now = Date.now();
		this.now = now;
		this.commitUse(now);
		this.set({ running: false, accumulatedMs: this.timer.accumulatedMs + Math.max(0, now - (this.timer.startedAt ?? now)), startedAt: null });
	}

	toggle() { if (this.timer.running) this.pause(); else this.play(); }

	/** Stop the current run; runs of at least a minute are saved (breaks to the journal only) */
	reset() {
		const now = Date.now();
		this.now = now;
		this.commitUse(now);
		const sec = Math.floor(elapsedAt(this.timer, now) / 1000);
		if (sec >= MIN_RECORD_SEC) this.record(this.timer, sec);
		this.set(STOPPED);
	}

	/** Pomodoro only: end this phase now and move to the next one */
	skip() {
		if (this.timer.mode === 'stopwatch') return;
		const now = Date.now();
		this.now = now;
		this.commitUse(now);
		const t = this.timer;
		const sec = Math.floor(elapsedAt(t, now) / 1000);
		if (sec >= MIN_RECORD_SEC) this.record(t, sec);
		if (t.mode === 'focus') {
			const cycle = t.cycle + 1;
			this.set({ mode: cycle % this.settings.long_every === 0 ? 'long' : 'short', cycle, ...STOPPED });
		} else {
			this.set({ mode: 'focus', cycle: t.mode === 'long' ? 0 : t.cycle, ...STOPPED });
		}
	}

	setMode(mode: Mode) {
		if (mode === this.timer.mode) return;
		if (!this.idle) this.reset();
		this.set({ mode, freeMs: 0, ...FRESH });
	}

	/** Stopwatch Work/Break; only while idle */
	setSwKind(kind: 'work' | 'break') {
		if (!this.idle || this.timer.swKind === kind) return;
		this.set({ swKind: kind, ...FRESH });
	}

	/** Leave a break (out of bought time or not): bill it, log it if it ran a minute, and switch to work */
	backToWork() {
		const now = Date.now();
		this.now = now;
		this.commitUse(now);
		const t = this.timer;
		const sec = Math.floor(elapsedAt(t, now) / 1000);
		if (sec >= MIN_RECORD_SEC) this.record(t, sec);
		if (t.mode === 'stopwatch') this.set({ swKind: 'work', ...STOPPED });
		else this.set({ mode: 'focus', cycle: t.mode === 'long' ? 0 : t.cycle, ...STOPPED });
	}

	/** After buying free time: a run paused for lack of it continues where it stopped */
	resumeAfterBuy() {
		if (!this.timer.outOfBank) return;
		this.set({ outOfBank: false });
		if (this.paidKind) this.play();
	}

	/** Type a new duration for a pomodoro mode: saved as that mode's default right away, retried until the server has it */
	setMinutes(mode: Mode, min: number): boolean {
		const key = mode === 'focus' ? 'work_min' : mode === 'short' ? 'short_min' : mode === 'long' ? 'long_min' : null;
		if (!key || !Number.isInteger(min) || min < 1 || min > 180) return false;
		this.settings = { ...this.settings, [key]: min };
		this.settingsPending = true;
		this.cacheConfig();
		void this.pushSettings();
		if (this.started) this.check(false);
		return true;
	}

	private async pushSettings() {
		if (!this.settingsPending) return;
		const version = ++this.settingsVersion;
		try {
			const saved = await focus.saveSettings({ ...this.settings });
			if (version !== this.settingsVersion) return;
			this.settings = saved;
			this.settingsPending = false;
			this.cacheConfig();
		} catch (err) {
			if (version !== this.settingsVersion) return;
			if (!(err instanceof ApiError) || !err.status || err.status === 401 || err.status === 408 || err.status === 429 || err.status >= 500) return;
			// Rejected: drop the local change and take the server copy
			this.settingsPending = false;
			this.cacheConfig();
			this.error = errorText(err);
			void this.loadConfig();
		}
	}

	/** Pick a tier by hand; this lets go of a picked task */
	selectTier(id: number | null) {
		if (this.isBreak) return;
		this.set({ tierId: id, taskId: null });
	}

	/** Pick a top-level task: the run's tier follows the task's */
	selectTask(id: string | null) {
		if (this.isBreak) return;
		this.set({ taskId: id, tierId: id ? (store.tasks[id]?.tier ?? null) : this.tierId });
	}

	/** Crafts (journal tags) for work runs; they stay picked until changed */
	setTags(ids: string[]) {
		this.set({ tags: [...new Set(ids)] });
	}

	async saveSettings(s: FocusSettings) {
		const version = ++this.settingsVersion;
		const saved = await focus.saveSettings(s);
		if (version === this.settingsVersion) {
			this.settings = saved;
			this.settingsPending = false;
		}
		this.cacheConfig();
		if (this.started) this.check(false);
	}
}

export const focusStore = new FocusStore();
