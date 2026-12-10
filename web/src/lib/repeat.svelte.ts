// Daily repeating tasks: the user marks a top-level task "Repeat for all days" in Settings, and every new day
// (business timezone) a fresh copy is added to the list. Templates are a per-device preference in localStorage.
// Each copy has a deterministic id and source_ref (template + day), so re-running never creates duplicates.
import type { Task } from './api.ts';
import { dayOf } from './stats.ts';
import { store } from './store.svelte.ts';

export interface RepeatTemplate {
	id: string;
	title: string;
	tier: number | null;
	/** The task the template was made from; it counts as the copy for `since` */
	origin: string;
	/** Day (YYYY-MM-DD) the template was created; copies start the day after */
	since: string;
}

const K_REPEAT = 'candy-repeat';

function read(): RepeatTemplate[] {
	try {
		const v = JSON.parse(localStorage.getItem(K_REPEAT) ?? '[]');
		return Array.isArray(v) ? v.filter((x) => x && typeof x.id === 'string' && typeof x.title === 'string') : [];
	} catch {
		return [];
	}
}

export const repeats = $state({ list: typeof localStorage === 'undefined' ? [] : read() });

function write() {
	try {
		localStorage.setItem(K_REPEAT, JSON.stringify(repeats.list));
	} catch {
		// Session-only if storage is unavailable
	}
}

const today = () => dayOf(new Date().toISOString());
const refPrefix = (tplId: string) => `repeat:${tplId}:`;

/** Whether a task is a template origin or one of its daily copies */
export function templateOf(task: Task): RepeatTemplate | undefined {
	return repeats.list.find((r) => r.origin === task.id || task.source_ref?.startsWith(refPrefix(r.id)));
}

export function startRepeat(task: Task) {
	if (task.parent_id != null || templateOf(task)) return;
	const id = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
	repeats.list = [...repeats.list, { id, title: task.title, tier: task.tier, origin: task.id, since: today() }];
	write();
}

export function stopRepeat(tplId: string) {
	repeats.list = repeats.list.filter((r) => r.id !== tplId);
	write();
}

const isOpen = (t: Task) => !t.deleted_at && t.status !== 'done' && t.status !== 'cancelled';

/** Add today's copy of every template that does not have one yet. Skips a template while an earlier copy is still open */
export function ensureToday() {
	if (!store.ready || store.rev === 0) return; // Wait for at least one sync so the cache reflects other devices
	const day = today();
	for (const r of repeats.list) {
		if (r.since >= day) continue;
		const id = `rep-${r.id}-${day.replace(/-/g, '')}`;
		if (store.tasks[id]) continue;
		const open = Object.values(store.tasks).some((t) => isOpen(t) && (t.id === r.origin || t.source_ref?.startsWith(refPrefix(r.id))));
		if (open) continue;
		store.add(r.title, null, { tier: r.tier, id, source: 'repeat', sourceRef: refPrefix(r.id) + day });
	}
}

/** Run after every sync and once a minute (catches midnight while offline); returns a teardown */
export function initRepeats() {
	const onSync = () => ensureToday();
	store.listeners.synced.add(onSync);
	const timer = setInterval(ensureToday, 60_000);
	const onStorage = (e: StorageEvent) => {
		if (e.key === K_REPEAT) repeats.list = read();
	};
	window.addEventListener('storage', onStorage);
	ensureToday();
	return () => {
		store.listeners.synced.delete(onSync);
		clearInterval(timer);
		window.removeEventListener('storage', onStorage);
	};
}
