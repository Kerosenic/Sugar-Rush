// Shared UI state: draft row, subtask collapsing, hidden top-level tasks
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
	/** Collapse state of a single parent */
	collapsed: {} as Record<string, boolean>,
	expanded: {} as Record<string, boolean>
});

export function toggleKids() {
	ui.hideKids = !ui.hideKids;
	ui.expanded = {};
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

export const kidsHidden =(id: string) => ui.hideKids ? !ui.expanded[id] : !!ui.collapsed[id];

export function setKidsHidden(id: string, hidden: boolean) {
	if (ui.hideKids) ui.expanded[id] = !hidden;
	else ui.collapsed[id] = hidden;
}
