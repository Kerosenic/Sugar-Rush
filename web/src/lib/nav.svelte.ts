// Sidebar / bottom-bar tabs plus which ones the user chose to hide. The hidden set is a per-device preference in localStorage.
// Game items follow game mode instead (shown only while it is on) and are not part of the hidden set.
import { gameStore } from './game/game.svelte.ts';
import type { IconName } from './pixel-icons.ts';

export type NavItem = { href: string; label: string; icon: IconName; fixed?: boolean; game?: boolean };

export const NAV: NavItem[] = [
	{ href: '/', label: 'To-do', icon: 'list' },
	{ href: '/logs', label: 'Logs', icon: 'logs' },
	{ href: '/time', label: 'Time', icon: 'time' },
	{ href: '/jar', label: 'Candy jar', icon: 'jar' },
	{ href: '/done', label: 'Done', icon: 'check' },
	{ href: '/game', label: 'Game', game: true, icon: 'star' },
	{ href: '/settings', label: 'Settings', fixed: true, icon: 'sliders' }
];

const KEY = 'candy-nav-hidden';

/** Tabs hidden until the user changes the visibility settings */
const DEFAULT_HIDDEN = ['/logs', '/done'];

const stored = (): string[] => {
	try {
		const raw = localStorage.getItem(KEY);
		if (raw === null) return [...DEFAULT_HIDDEN];
		const v = JSON.parse(raw);
		return Array.isArray(v) ? v.filter((h): h is string => typeof h === 'string') : [...DEFAULT_HIDDEN];
	} catch { return [...DEFAULT_HIDDEN]; }
};

export const nav = $state({ hidden: typeof localStorage === 'undefined' ? [...DEFAULT_HIDDEN] : stored() });

export const visibleNav = () => NAV.filter((n) => (n.game ? gameStore.enabled : n.fixed || !nav.hidden.includes(n.href)));

export function setNavVisible(href: string, visible: boolean) {
	const item = NAV.find((n) => n.href === href);
	if (!item || item.fixed || item.game) return;
	nav.hidden = visible ? nav.hidden.filter((h) => h !== href) : [...new Set([...nav.hidden, href])];
	try { localStorage.setItem(KEY, JSON.stringify(nav.hidden)); } catch { /* Session-only if storage is unavailable */ }
}

if (typeof window !== 'undefined') {
	window.addEventListener('storage', (e) => { if (e.key === KEY) nav.hidden = stored(); });
}
