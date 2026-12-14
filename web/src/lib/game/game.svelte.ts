// Game mode state: server snapshot + local outbox of buy/spend events + a projection of queued task changes,
// so the balance and bought time update immediately (also offline) and reconcile after each sync.
// The ledger itself lives on the server (docs/03-api.md §11); task points are always decided there.
// Must not import the focus timer (the timer imports this store; wallet.svelte.ts links the two).
import { ApiError, errorText, type Status, type Task } from '#lib/api.ts';
import { journalTime } from '#lib/focus/client.ts';
import { store } from '#lib/store.svelte.ts';
import { offlineDays } from '#lib/offline-days.svelte.ts';
import { dayOf } from '#lib/stats.ts';
import { DEFAULT_GAME_SETTINGS, game, type GameEventInput, type GameSettings, type GameSnapshot, type LedgerEvent, type ResetTarget } from './client.ts';

interface Pending { event: GameEventInput; /** Epoch ms the server accepted it (kept until a later snapshot includes it) */ sent_at?: number; error?: string }
/** A task's state before its first local change since the last snapshot */
interface Baseline { status: Status; points: number | null; deleted?: boolean }
interface Cached { snap: GameSnapshot | null; base: Record<string, Baseline> }

const K_SNAP = 'candy-game';
const K_OUTBOX = 'candy-game-outbox';
const K_PENDING = 'candy-game-settings-pending';
export const K_HOWTO = 'candy-game-howto';
const FALLBACK_TZ = 'Asia/Shanghai';
export const BUY_STEP_MIN = 5;
export const BUY_MAX_MIN = 600;

function load<T>(key: string, fallback: T): T {
	try {
		const raw = localStorage.getItem(key);
		return raw ? (JSON.parse(raw) as T) : fallback;
	} catch { return fallback; }
}
function save(key: string, value: unknown) {
	try {
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, JSON.stringify(value));
	} catch { /* Quota: in-memory state still works */ }
}
function readOutbox(): Pending[] {
	const v = load<unknown>(K_OUTBOX, []);
	return Array.isArray(v) ? (v as Pending[]) : [];
}
const retryable = (err: unknown) => !(err instanceof ApiError) || !err.status || err.status === 401 || err.status === 408 || err.status === 429 || err.status >= 500;

/** A task earns while it is done and not deleted (mirrors the server) */
const counts = (t: { status: Status; deleted_at?: string | null; deleted?: boolean }) => t.status === 'done' && !t.deleted_at && !t.deleted;
const baseline = (t: Task): Baseline => ({ status: t.status, points: t.points ?? null, deleted: !!t.deleted_at });

/** What a completed task is worth under the given settings (mirrors the server's taskValueMilli) */
export function taskValueMilli(t: Pick<Task, 'parent_id' | 'tier' | 'points'>, s: GameSettings): number {
	if (t.parent_id !== null) return Math.round(s.subtask_bonus * 1000);
	const tier = t.tier === null ? undefined : s.tier_points[String(t.tier)];
	return Math.round((t.points ?? tier ?? s.default_points) * 1000);
}

class GameStore {
	snap = $state<GameSnapshot | null>(null);
	outbox = $state<Pending[]>([]);
	/** Settings changed locally and not yet confirmed by the server */
	pendingSettings = $state<GameSettings | null>(null);
	base = $state<Record<string, Baseline>>({});
	events = $state<LedgerEvent[] | null>(null);
	error = $state('');
	/** Epoch ms the current snapshot was requested (anything the server got before then is in it); 0 if not fetched here */
	snapAt = $state(0);

	settings = $derived(this.pendingSettings ?? this.snap?.settings ?? DEFAULT_GAME_SETTINGS);
	enabled = $derived(this.settings.enabled);
	/** Settings are known (a snapshot or a local change), so `enabled` is not just the default */
	known = $derived(this.snap !== null || this.pendingSettings !== null);
	priceMilli = $derived(Math.round(this.settings.price_per_min * 1000));
	failed = $derived(this.outbox.filter((p) => p.error));
	private queued = $derived(this.outbox.filter((p) => !p.error));

	/** Points the server will award or take back for task changes made here since the last snapshot */
	taskDeltaMilli = $derived.by(() => {
		const awards = this.snap?.awards ?? {};
		const s = this.settings;
		let sum = 0;
		for (const [id, b] of Object.entries(this.base)) {
			const t = store.tasks[id];
			if (!t) continue;
			// Done on an offline day: the server holds the points until the day is back online
			if (counts(t) && t.completed_at && t.completed_at >= '2000-01-01' && offlineDays.has(dayOf(t.completed_at))) continue;
			const award = awards[id];
			if (!counts(t)) {
				if (award !== undefined) sum -= award;
			} else if (!s.enabled) {
				continue;
			} else if (award === undefined) {
				if (!counts(b)) sum += taskValueMilli(t, s);
			} else if (t.parent_id === null && (t.points ?? null) !== b.points && t.points != null) {
				// A cleared override goes back to the value earned at completion, which only the server knows: shown after the next snapshot
				sum += taskValueMilli(t, s) - award;
			}
		}
		return sum;
	});

	/** Committed balance: snapshot + queued purchases + projected task points (no live or unsent work points) */
	balanceMilli = $derived(
		(this.snap?.balance_milli ?? 0) + this.taskDeltaMilli
		- this.queued.reduce((n, p) => n + (p.event.kind === 'buy' ? p.event.cost_milli : 0), 0)
	);
	/** Bought free time left, in seconds (never below 0) */
	bankSec = $derived(Math.max(0, (this.snap?.bank_sec ?? 0)
		+ this.queued.reduce((n, p) => n + (p.event.kind === 'buy' ? p.event.minutes * 60 : -p.event.seconds), 0)));
	/** Largest purchase the committed balance covers, in 5-minute steps (0 if not even 5 minutes) */
	affordableMin = $derived(this.priceMilli <= 0 ? (this.balanceMilli >= 0 ? BUY_MAX_MIN : 0)
		: Math.max(0, Math.min(BUY_MAX_MIN, Math.floor(this.balanceMilli / (this.priceMilli * BUY_STEP_MIN)) * BUY_STEP_MIN)));

	private started = false;
	private flushing = false;
	private refreshing = false;
	private refreshAgain = false;

	private readLocal() {
		const c = load<Partial<Cached>>(K_SNAP, {});
		this.snap = c.snap ?? null;
		this.base = c.base ?? {};
		this.outbox = readOutbox();
		this.pendingSettings = load<GameSettings | null>(K_PENDING, null);
	}
	private persist() { save(K_SNAP, { snap: this.snap, base: this.base } satisfies Cached); }
	private saveOutbox() { save(K_OUTBOX, this.outbox); }

	/** Remember a task's state right before its first local change since the last snapshot */
	private track(id: string) {
		if (id in this.base) return;
		const t = store.tasks[id];
		if (!t) return;
		this.base = { ...this.base, [id]: baseline(t) };
		this.persist();
	}

	private when() { return journalTime(Date.now(), this.snap?.time_zone ?? FALLBACK_TZ); }

	/** Start syncing: flush the outbox and refresh on load, when online/visible, after task syncs and focus flushes. Runs once */
	start() {
		if (typeof window === 'undefined' || this.started) return () => {};
		this.started = true;
		this.readLocal();
		const local = (id: string) => this.track(id);
		const synced = () => void this.refresh();
		const resume = () => { void this.flush(); void this.refresh(); };
		const visible = () => { if (!document.hidden) resume(); };
		const storage = (e: StorageEvent) => {
			if (e.key === K_SNAP) this.snap = load<Partial<Cached>>(K_SNAP, {}).snap ?? this.snap;
			if (e.key === K_OUTBOX) this.outbox = readOutbox();
			if (e.key === K_PENDING) this.pendingSettings = load<GameSettings | null>(K_PENDING, null);
		};
		store.listeners.local.add(local);
		store.listeners.synced.add(synced);
		window.addEventListener('online', resume);
		window.addEventListener('storage', storage);
		window.addEventListener('candy-focus-flushed', synced);
		document.addEventListener('visibilitychange', visible);
		const retry = setInterval(() => void this.flush(), 30_000);
		resume();
		return () => {
			this.started = false;
			clearInterval(retry);
			store.listeners.local.delete(local);
			store.listeners.synced.delete(synced);
			window.removeEventListener('online', resume);
			window.removeEventListener('storage', storage);
			window.removeEventListener('candy-focus-flushed', synced);
			document.removeEventListener('visibilitychange', visible);
		};
	}

	/** Fetch the server snapshot; concurrent calls merge into one more round */
	async refresh() {
		if (this.refreshing) { this.refreshAgain = true; return; }
		this.refreshing = true;
		try {
			do {
				this.refreshAgain = false;
				const t0 = Date.now();
				// Tasks with nothing left in the sync queue are already on the server, so this snapshot covers them
				const queued = new Set(store.queue.map((q) => q.id));
				const settled: Record<string, Baseline> = {};
				for (const id of Object.keys(this.base)) {
					if (queued.has(id)) continue;
					const t = store.tasks[id];
					settled[id] = t ? baseline(t) : this.base[id];
				}
				const snap = await game.get();
				this.snap = snap;
				this.snapAt = t0;
				// A task changed again while the request was in flight projects from the state the server saw
				const now = new Set(store.queue.map((q) => q.id));
				const base = { ...this.base };
				for (const [id, st] of Object.entries(settled)) {
					if (now.has(id)) base[id] = st;
					else delete base[id];
				}
				this.base = base;
				const outbox = readOutbox();
				const kept = outbox.filter((p) => !(p.sent_at && p.sent_at <= t0));
				this.outbox = kept;
				if (kept.length !== outbox.length) this.saveOutbox();
				const pending = this.pendingSettings;
				if (pending && Date.parse(snap.settings.updated_at) >= Date.parse(pending.updated_at)) this.setPending(null);
				this.persist();
				this.error = '';
			} while (this.refreshAgain);
		} catch (e) {
			if (!(e instanceof ApiError) || e.status) this.error = errorText(e);
		} finally { this.refreshing = false; }
	}

	/** Push pending settings and queued events; the server is idempotent on event ids */
	async flush() {
		if (this.flushing || typeof navigator === 'undefined' || !navigator.onLine) return;
		this.flushing = true;
		let sent = false;
		try {
			// Settings saved while this flush was busy would otherwise wait for the next retry: go round again
			let pushed: string | null;
			do {
				pushed = await this.pushSettings();
				while (navigator.onLine) {
					const item = this.outbox.find((p) => !p.error && !p.sent_at);
					if (!item) break;
					try {
						await game.addEvent(item.event);
						sent = true;
						const at = Date.now();
						this.outbox = readOutbox().map((p) => (p.event.id === item.event.id ? { ...p, sent_at: at } : p));
					} catch (err) {
						if (retryable(err)) break;
						this.outbox = readOutbox().map((p) => (p.event.id === item.event.id ? { ...p, error: (err as Error).message || 'Rejected by the server' } : p));
					}
					this.saveOutbox();
				}
			} while (navigator.onLine && this.pendingSettings && this.pendingSettings.updated_at !== pushed);
		} finally { this.flushing = false; }
		if (sent) await this.refresh();
	}

	private setPending(s: GameSettings | null) {
		this.pendingSettings = s;
		save(K_PENDING, s);
	}

	/** Push the pending settings; returns the updated_at it tried (null if nothing was pending) */
	private async pushSettings(): Promise<string | null> {
		const p = this.pendingSettings;
		if (!p) return null;
		try {
			const s = await game.saveSettings($state.snapshot(p) as GameSettings);
			if (this.snap) { this.snap = { ...this.snap, settings: s }; this.persist(); }
			if (this.pendingSettings?.updated_at === p.updated_at) this.setPending(null);
			if (!this.snap) void this.refresh();
		} catch (err) {
			if (retryable(err)) return p.updated_at;
			if (this.pendingSettings?.updated_at === p.updated_at) this.setPending(null);
			this.error = errorText(err);
		}
		return p.updated_at;
	}

	/** Change settings: shown immediately, kept as pending until the server confirms (last writer wins on updated_at) */
	saveSettings(patch: Partial<Omit<GameSettings, 'updated_at'>>) {
		const cur = $state.snapshot(this.settings) as GameSettings;
		const ts = Math.max(Date.now(), Date.parse(cur.updated_at) + 1);
		this.setPending({ ...cur, ...patch, tier_points: { ...(patch.tier_points ?? cur.tier_points) }, updated_at: new Date(ts).toISOString() });
		void this.flush();
	}

	canAfford(minutes: number) {
		return minutes * this.priceMilli <= this.balanceMilli;
	}

	/** Buy free time (5..600 minutes in 5-minute steps). Purchases are final. Returns false if not affordable */
	buy(minutes: number): boolean {
		if (!Number.isInteger(minutes) || minutes < BUY_STEP_MIN || minutes > BUY_MAX_MIN || minutes % BUY_STEP_MIN) return false;
		if (!this.canAfford(minutes)) return false;
		this.queue({ id: crypto.randomUUID(), kind: 'buy', minutes, cost_milli: minutes * this.priceMilli, ...this.when() });
		return true;
	}

	/** Use bought time; a no-op if this id is already queued (so tabs sharing a run cannot bill twice) */
	spend(id: string, seconds: number, ref: string) {
		if (seconds < 1) return;
		this.queue({ id, kind: 'spend', seconds: Math.min(86400, Math.floor(seconds)), ref, ...this.when() });
	}

	private queue(event: GameEventInput) {
		const current = readOutbox();
		if (current.some((p) => p.event.id === event.id)) { this.outbox = current; return; }
		this.outbox = [...current, { event }];
		this.saveOutbox();
		void this.flush();
	}

	discardFailed() {
		this.outbox = readOutbox().filter((p) => !p.error);
		this.saveOutbox();
	}

	/**
	 * Reset the points balance or the bought free time to 0 (online only). Queued purchases and uses are sent first,
	 * so they land before the reset. Returns an error message, or '' on success
	 */
	async resetBalance(target: ResetTarget): Promise<string> {
		if (typeof navigator !== 'undefined' && !navigator.onLine) return 'Resetting needs a connection';
		await this.flush();
		try {
			await game.reset(target);
		} catch (err) { return errorText(err); }
		await this.refresh();
		void this.loadEvents(20);
		return '';
	}

	async loadEvents(limit = 20) {
		try { this.events = (await game.events(limit)).events; } catch { /* Keep the last list while offline */ }
	}

	/** Forget all local game state (after a backup import); call refresh() afterwards */
	reset() {
		this.snap = null;
		this.snapAt = 0;
		this.base = {};
		this.outbox = [];
		this.events = null;
		this.pendingSettings = null;
		for (const k of [K_SNAP, K_OUTBOX, K_PENDING]) save(k, null);
	}
}

export const gameStore = new GameStore();
