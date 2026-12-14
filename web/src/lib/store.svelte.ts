// Local-first task store: cache + offline queue + sync (see the sync protocol in docs/01-prd.md)
import { api, ApiError, type Change, type Fields, type Task } from './api.ts';
import { taxonomy } from './taxonomy.svelte.ts';

const K_TASKS = 'candy-tasks';
const K_QUEUE = 'candy-queue';
const K_REV = 'candy-rev';

function load<T>(key: string, d: T): T {
	try {
		const raw = localStorage.getItem(key);
		return raw == null ? d : (JSON.parse(raw) as T);
	} catch {
		return d;
	}
}
function save(key: string, v: unknown) {
	try {
		localStorage.setItem(key, JSON.stringify(v));
	} catch {
		// A full quota only costs us the cache, the in-memory state is unaffected
	}
}

const uuid = () => crypto.randomUUID();
const nowISO = () => new Date().toISOString();

class Store {
	/** All tasks (including completed and soft-deleted ones; views filter as needed) */
	tasks = $state<Record<string, Task>>({});
	/** Pending queue: changes to the same task are merged into one item */
	queue = $state<Change[]>([]);
	rev = 0;
	online = $state(true);
	syncing = $state(false);
	error = $state('');
	ready = $state(false);

	/** Plain hooks for other stores: local(id) fires before a queued change is applied, synced() after each successful sync */
	readonly listeners = { local: new Set<(id: string) => void>(), synced: new Set<() => void>() };

	private timer: ReturnType<typeof setInterval> | undefined;
	private again = false;
	private inited = false;

	pending = $derived(this.queue.length);

	/** Start: read the local cache for immediate use, then sync in the background. Runs once, re-entry is ignored */
	init() {
		if (this.inited) return () => {};
		this.inited = true;
		this.tasks = load<Record<string, Task>>(K_TASKS, {});
		this.queue = load<Change[]>(K_QUEUE, []);
		this.rev = load<number>(K_REV, 0);
		this.ready = true;
		this.online = navigator.onLine;

		// Keep the listeners so teardown can really remove them (otherwise they pile up as you switch pages)
		const kick = () => void this.sync();
		const onOnline = () => kick();
		const onOffline = () => (this.online = false);
		const onVisible = () => {
			if (document.visibilityState === 'visible') kick();
		};
		window.addEventListener('online', onOnline);
		window.addEventListener('offline', onOffline);
		document.addEventListener('visibilitychange', onVisible);
		this.timer = setInterval(kick, 30_000);
		kick();

		return () => {
			clearInterval(this.timer);
			window.removeEventListener('online', onOnline);
			window.removeEventListener('offline', onOffline);
			document.removeEventListener('visibilitychange', onVisible);
			this.inited = false;
		};
	}

	/** Clear local data on logout */
	reset() {
		this.tasks = {};
		this.queue = [];
		this.rev = 0;
		for (const k of [K_TASKS, K_QUEUE, K_REV]) localStorage.removeItem(k);
	}

	private persist() {
		save(K_TASKS, this.tasks);
		save(K_QUEUE, this.queue);
		save(K_REV, this.rev);
	}

	/** Local change: applies immediately + queues it (merged per task, newest fields win) + triggers a sync */
	private enqueue(id: string, fields: Fields) {
		for (const fn of this.listeners.local) fn(id);
		const cur = this.tasks[id];
		const ts = new Date(Math.max(Date.now(), cur ? Date.parse(cur.updated_at) + 1 : 0)).toISOString();
		if (cur) this.tasks[id] = { ...cur, ...fields, updated_at: ts } as Task;
		const i = this.queue.findIndex((q) => q.id === id);
		if (i >= 0) this.queue[i] = { id, updated_at: ts, fields: { ...this.queue[i].fields, ...fields } };
		else this.queue.push({ id, updated_at: ts, fields });
	}

	private flush() {
		this.persist();
		void this.sync();
	}

	private mutate(id: string, fields: Fields) {
		this.enqueue(id, fields);
		this.flush();
	}

	// -- View queries --
	live = $derived(Object.values(this.tasks).filter((t) => !t.deleted_at));

	children(parentId: string | null): Task[] {
		return this.live.filter((t) => t.parent_id === parentId).sort((a, b) => a.pos - b.pos || a.id.localeCompare(b.id));
	}

	roots(delayed: boolean): Task[] {
		return this.children(null)
			.filter((t) => t.status !== 'done' && t.status !== 'cancelled' && (t.status === 'delayed') === delayed)
			.sort((a, b) => taxonomy.rank(a.tier) - taxonomy.rank(b.tier));
	}

	/** The task itself plus all non-deleted descendants */
	subtree(id: string): Task[] {
		const out: Task[] = [];
		const walk = (pid: string) => {
			for (const c of this.children(pid)) {
				out.push(c);
				walk(c.id);
			}
		};
		const self = this.tasks[id];
		if (self) out.push(self);
		walk(id);
		return out;
	}

	// -- Writes --
	/**
	 * Create a task; top-level titles have their T1~T4 prefix recognized (a typed prefix wins over `opts.tier`).
	 * `opts.id` / `opts.source` / `opts.sourceRef` let callers create idempotent tasks (e.g. daily repeats). Returns the new task id
	 */
	add(
		title: string,
		parentId: string | null = null,
		opts: { after?: string | null; tier?: number | null; flag?: string | null; id?: string; source?: string; sourceRef?: string } = {}
	): string | null {
		let t = title.trim();
		if (!t) return null;
		if (opts.id && this.tasks[opts.id]) return null;
		let tier: number | null = parentId == null && opts.tier != null && taxonomy.tier(opts.tier) ? opts.tier : null;
		if (parentId == null) {
			const m = /^[Tt](\d{1,3})\s+(.+)$/.exec(t);
			if (m && taxonomy.tier(Number(m[1]))) {
				tier = Number(m[1]);
				t = m[2].trim();
			}
		}
		const sibs = this.children(parentId);
		const anchor = sibs.findIndex((s) => s.id === opts.after);
		const index = opts.after === null ? 0 : anchor < 0 ? sibs.length : anchor + 1;
		const pos = this.positionAt(sibs, index);
		const id = opts.id ?? uuid();
		const ts = nowISO();
		const source = opts.source ?? 'manual';
		const source_ref = opts.sourceRef ?? null;
		const flag = opts.flag != null && taxonomy.flag(opts.flag) ? opts.flag : null;
		const fields: Fields = { parent_id: parentId, pos, title: t, status: 'todo', tier, flag, created_at: ts };
		this.tasks[id] = { id, parent_id: parentId, pos, title: t, status: 'todo', tier, flag, note: null, source, source_ref, created_at: ts, updated_at: ts, completed_at: null, deleted_at: null, points: null, rev: 0 };
		this.queue.push({ id, updated_at: ts, fields: { ...fields, source, ...(source_ref ? { source_ref } : {}) } });
		this.flush();
		return id;
	}

	private positionAt(sibs: Task[], index: number): number {
		const prev = sibs[index - 1]?.pos;
		const next = sibs[index]?.pos;
		const pos = prev === undefined ? (next ?? 2) - 1 : next === undefined ? prev + 1 : prev / 2 + next / 2;
		if (Number.isFinite(pos) && (prev === undefined || pos > prev) && (next === undefined || pos < next)) return pos;

		// Equal or tightly packed positions leave no representable midpoint.
		for (const [i, sibling] of sibs.entries()) {
			const pos = i < index ? i + 1 : i + 2;
			if (sibling.pos !== pos) this.enqueue(sibling.id, { pos });
		}
		return index + 1;
	}

	move(id: string, targetId: string, side: 'before' | 'after') {
		const task = this.tasks[id];
		const target = this.tasks[targetId];
		if (!task || !target || task.deleted_at || target.deleted_at || id === targetId || task.parent_id !== target.parent_id) return;
		if (task.parent_id === null && (
			task.tier !== target.tier || (task.status === 'delayed') !== (target.status === 'delayed')
			|| task.status === 'done' || task.status === 'cancelled' || target.status === 'done' || target.status === 'cancelled'
		)) return;
		const sibs = this.children(task.parent_id);
		const from = sibs.findIndex((s) => s.id === id);
		const to = sibs.findIndex((s) => s.id === targetId);
		if (from < 0 || to < 0) return;
		if ((side === 'before' && from === to - 1) || (side === 'after' && from === to + 1)) return;
		sibs.splice(from, 1);
		const index = sibs.findIndex((s) => s.id === targetId) + (side === 'after' ? 1 : 0);
		this.mutate(id, { pos: this.positionAt(sibs, index) });
	}

	edit(id: string, fields: Fields) {
		if (this.tasks[id]) this.mutate(id, fields);
	}

	/** Check off a subtask (only itself, no cascade) */
	toggle(id: string) {
		const t = this.tasks[id];
		if (!t) return;
		if (t.status === 'done') this.mutate(id, { status: 'todo', completed_at: null });
		else this.mutate(id, { status: 'done', completed_at: nowISO() });
	}

	/**
	 * Complete a top-level task: mark the whole subtree (unfinished subtasks get a completion time too, the block goes into the jar).
	 * Returns an undo function that restores every node's status and completion time.
	 */
	complete(id: string): () => void {
		const before = this.subtree(id).map((t) => ({ id: t.id, status: t.status, completed_at: t.completed_at }));
		const ts = nowISO();
		for (const b of before) {
			if (b.status !== 'done') this.mutate(b.id, { status: 'done', completed_at: ts });
		}
		// The top-level task itself always needs a completion time
		if (this.tasks[id]?.completed_at == null) this.mutate(id, { status: 'done', completed_at: ts });
		return () => {
			for (const b of before) this.mutate(b.id, { status: b.status, completed_at: b.completed_at });
		};
	}

	/**
	 * Un-complete a task and any done ancestors (an open subtask can't sit under a done parent).
	 * Returns an undo function that restores every touched node's status and completion time.
	 */
	reopen(id: string): () => void {
		const before: { id: string; status: Task['status']; completed_at: string | null }[] = [];
		for (let t: Task | undefined = this.tasks[id]; t; t = t.parent_id ? this.tasks[t.parent_id] : undefined) {
			if (t.status === 'done') before.push({ id: t.id, status: t.status, completed_at: t.completed_at });
		}
		for (const b of before) this.mutate(b.id, { status: 'todo', completed_at: null });
		return () => {
			for (const b of before) this.mutate(b.id, { status: b.status, completed_at: b.completed_at });
		};
	}

	/** Soft delete (with the subtree); returns an undo function */
	remove(id: string): () => void {
		const ids = this.subtree(id).map((t) => t.id);
		const ts = nowISO();
		for (const i of ids) this.mutate(i, { deleted_at: ts });
		return () => {
			for (const i of ids) this.mutate(i, { deleted_at: null });
		};
	}

	/** Tab indent: become the last subtask of the previous sibling */
	indent(id: string) {
		const t = this.tasks[id];
		if (!t) return;
		const sibs = t.parent_id === null ? this.roots(t.status === 'delayed') : this.children(t.parent_id);
		const i = sibs.findIndex((s) => s.id === id);
		if (i <= 0) return;
		const prev = sibs[i - 1];
		const kids = this.children(prev.id);
		this.mutate(id, { parent_id: prev.id, pos: (kids.length ? kids[kids.length - 1].pos : 0) + 1, tier: null });
	}

	/** Shift+Tab outdent: become the next sibling of the parent */
	outdent(id: string) {
		const t = this.tasks[id];
		if (!t || t.parent_id == null) return;
		const parent = this.tasks[t.parent_id];
		if (!parent) return;
		const sibs = this.children(parent.parent_id);
		const i = sibs.findIndex((s) => s.id === parent.id);
		const pos = sibs[i + 1] ? (parent.pos + sibs[i + 1].pos) / 2 : parent.pos + 1;
		this.mutate(id, { parent_id: parent.parent_id, pos, tier: parent.parent_id == null ? parent.tier : null });
	}

	// -- Sync --
	/** Push the queue and pull the delta; concurrent calls merge into the next round */
	async sync() {
		if (this.syncing) {
			this.again = true;
			return;
		}
		this.syncing = true;
		try {
			do {
				this.again = false;
				const sent = this.queue.slice(0, 500).map((q) => ({ ...q, fields: { ...q.fields } }));
				const res = sent.length ? await api.push(this.rev, sent) : await api.pull(this.rev);
				// Changes that were sent leave the queue; changes made while sending (same task, newer updated_at) are kept
				this.queue = this.queue.filter((q) => {
					const s = sent.find((x) => x.id === q.id);
					return !(s && s.updated_at === q.updated_at);
				});
				this.merge(res.tasks);
				this.rev = Math.max(this.rev, res.rev);
				this.persist();
				this.online = true;
				this.error = '';
				for (const fn of this.listeners.synced) fn();
			} while (this.again || this.queue.length);
		} catch (e) {
			if (e instanceof ApiError && e.status === 0) this.online = false;
			else this.error = (e as Error).message;
		} finally {
			this.syncing = false;
		}
	}

	/** Merge server data: fields with unsent changes still in the queue keep the local value */
	private merge(remote: Task[]) {
		for (const r of remote) {
			const q = this.queue.find((x) => x.id === r.id);
			this.tasks[r.id] = q ? ({ ...r, ...q.fields } as Task) : r;
		}
	}
}

export const store = new Store();
