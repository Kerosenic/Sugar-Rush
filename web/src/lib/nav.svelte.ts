// Sidebar / bottom-bar tabs plus which ones the user chose to hide. The hidden set is a per-device preference in localStorage.
// Game items follow game mode instead (shown only while it is on) and are not part of the hidden set.
import { gameStore } from './game/game.svelte.ts';

export type NavItem = { href: string; label: string; paths: string[]; fixed?: boolean; game?: boolean };

export const NAV: NavItem[] = [
	{ href: '/', label: 'List', paths: ['M5 6.5h14', 'M5 12h14', 'M5 17.5h9'] },
	{ href: '/logs', label: 'Logs', paths: ['M6.5 3.5h11a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5z', 'M9 8.5h6', 'M9 12h6', 'M9 15.5h3.5'] },
	{ href: '/time', label: 'Time', paths: ['M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18', 'M12 7v5l3 2'] },
	{ href: '/jar', label: 'Candy jar', paths: ['M8 4h8', 'M7 4v2.5L5.5 9v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V9L17 6.5V4', 'M9 14.5h.01', 'M13.5 15.5h.01', 'M11.5 12h.01'] },
	{ href: '/done', label: 'Done', paths: ['M20 6 9.5 17 4 11.5'] },
	{ href: '/game', label: 'Game', game: true, paths: ['M12 3.5l2.6 5.3 5.9.85-4.25 4.15 1 5.85L12 16.9l-5.25 2.75 1-5.85L3.5 9.65l5.9-.85z'] },
	{ href: '/settings', label: 'Settings', fixed: true, paths: ['M4 8h8', 'M17.5 8H20', 'M4 16h2.5', 'M12 16h8', 'M15 5.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z', 'M9.5 13.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z'] }
];

const KEY = 'candy-nav-hidden';

const stored = (): string[] => {
	try {
		const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
		return Array.isArray(v) ? v.filter((h): h is string => typeof h === 'string') : [];
	} catch { return []; }
};

export const nav = $state({ hidden: typeof localStorage === 'undefined' ? [] as string[] : stored() });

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
