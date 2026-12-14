// Shared UI state: draft row, subtask collapsing, hidden top-level tasks
const K_COLLAPSED = 'candy-collapsed', K_EXPANDED = 'candy-expanded';
function readMap(key: string): Record<string, boolean> {
	try {
		const v = JSON.parse(localStorage.getItem(key) ?? '{}');
		return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
	} catch { return {}; }
}
/** Store only the true entries, so the map stays small as tasks come and go */
function saveMap(key: string, map: Record<string, boolean>) {
	const kept = Object.fromEntries(Object.entries(map).filter(([, v]) => v));
	try { localStorage.setItem(key, JSON.stringify(kept)); } catch { /* Session-only if storage is unavailable */ }
}

export interface Draft {
	parent: string | null;
	/** null = first child; undefined = append; id = after that sibling */
	after?: string | null;
	text: string;
}

export const ui = $state({
	draft: null as Draft | null,
	/** Collapse all subtasks globally (the one-tap switch at the top of the list page) */
	hideKids: localStorage.getItem('candy-hide-kids') === '1',
	/** Collapse state of a single parent; remembered per device so a reload keeps it */
	collapsed: readMap(K_COLLAPSED),
	expanded: readMap(K_EXPANDED)
});

export function toggleKids() {
	ui.hideKids = !ui.hideKids;
	ui.expanded = {};
	saveMap(K_EXPANDED, ui.expanded);
	try {
		localStorage.setItem('candy-hide-kids', ui.hideKids ? '1' : '0');
	} catch {
		// If it cannot be stored, it only lasts this session
	}
}

// Top-level tasks the user hid from the main list; they sit in a collapsed "Hidden tasks" card at the bottom.
// Per-device preference in localStorage, like the hidden nav tabs.
const K_HIDDEN = 'candy-hidden-tasks';
function readHidden(): string[] {
	try {
		const v = JSON.parse(localStorage.getItem(K_HIDDEN) ?? '[]');
		return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
	} catch { return []; }
}
export const hiddenTasks = $state({ ids: readHidden() });
export const isTaskHidden = (id: string) => hiddenTasks.ids.includes(id);
export function setTaskHidden(id: string, hidden: boolean) {
	hiddenTasks.ids = hidden ? [...new Set([...hiddenTasks.ids, id])] : hiddenTasks.ids.filter((x) => x !== id);
	try { localStorage.setItem(K_HIDDEN, JSON.stringify(hiddenTasks.ids)); } catch { /* Session-only if storage is unavailable */ }
}
if (typeof window !== 'undefined') {
	window.addEventListener('storage', (e) => { if (e.key === K_HIDDEN) hiddenTasks.ids = readHidden(); });
}

// Per-feature visibility toggles (Settings > Visibility > Features). Per-device preferences; on by default except offline jar cards.
const SHOW_KEYS = { shake: 'candy-show-shake', freeTime: 'candy-show-free-time', history: 'candy-show-history', completed: 'candy-show-completed', offlineCard: 'candy-show-offline-card' } as const;
export type ShowKey = keyof typeof SHOW_KEYS;
const SHOW_DEFAULT: Record<ShowKey, boolean> = { shake: true, freeTime: true, history: true, completed: true, offlineCard: false };
const readShow = (k: ShowKey) => {
	try {
		const v = localStorage.getItem(SHOW_KEYS[k]);
		return v === null ? SHOW_DEFAULT[k] : v !== '0';
	} catch { return SHOW_DEFAULT[k]; }
};
export const showPrefs = $state<Record<ShowKey, boolean>>({ shake: readShow('shake'), freeTime: readShow('freeTime'), history: readShow('history'), completed: readShow('completed'), offlineCard: readShow('offlineCard') });
export function setShow(k: ShowKey, show: boolean) {
	showPrefs[k] = show;
	try { localStorage.setItem(SHOW_KEYS[k], show ? '1' : '0'); } catch { /* Session-only if storage is unavailable */ }
}
if (typeof window !== 'undefined') {
	window.addEventListener('storage', (e) => {
		for (const k of Object.keys(SHOW_KEYS) as ShowKey[]) if (e.key === SHOW_KEYS[k]) showPrefs[k] = readShow(k);
	});
}

export const kidsHidden =(id: string) => ui.hideKids ? !ui.expanded[id] : !!ui.collapsed[id];

export function setKidsHidden(id: string, hidden: boolean) {
	if (ui.hideKids) {
		ui.expanded[id] = !hidden;
		saveMap(K_EXPANDED, ui.expanded);
	} else {
		ui.collapsed[id] = hidden;
		saveMap(K_COLLAPSED, ui.collapsed);
	}
}

// Open/closed state of the collapsible cards on the To-do page (and similar show/hide toggles),
// remembered per device so they stay the way the user left them.
const K_FOLDS = 'candy-folds';
const FOLD_DEFAULTS: Record<string, boolean> = { delayed: false, today: true, hidden: false, jarSubs: false };
export const folds = $state<Record<string, boolean>>({ ...FOLD_DEFAULTS, ...readMap(K_FOLDS) });
export function setFold(id: string, open: boolean) {
	folds[id] = open;
	try { localStorage.setItem(K_FOLDS, JSON.stringify(folds)); } catch { /* Session-only if storage is unavailable */ }
}
if (typeof window !== 'undefined') {
	window.addEventListener('storage', (e) => {
		if (e.key === K_FOLDS) Object.assign(folds, FOLD_DEFAULTS, readMap(K_FOLDS));
		if (e.key === K_COLLAPSED) ui.collapsed = readMap(K_COLLAPSED);
		if (e.key === K_EXPANDED) ui.expanded = readMap(K_EXPANDED);
	});
}
