// Light/dark theme: follow system / light / dark. The choice is kept in localStorage;
// theme-init.js applies the same preference before first paint and syncs data-theme to the browser and the PWA.
export type ThemeMode = 'system' | 'light' | 'dark';
const KEY = 'candy-theme';

const media = typeof matchMedia === 'undefined' ? null : matchMedia('(prefers-color-scheme: dark)');
const stored = (): ThemeMode => {
	try {
		const v = localStorage.getItem(KEY);
		return v === 'light' || v === 'dark' ? v : 'system';
	} catch { return 'system'; }
};

export const theme = $state({ mode: stored(), dark: false });

function apply(animate: boolean) {
	const dark = theme.mode === 'dark' || (theme.mode === 'system' && !!media?.matches);
	theme.dark = dark;
	const root = document.documentElement;
	if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
		// Fade colors during a switch, then remove it, so no transition sits on every element the rest of the time
		root.classList.add('theme-fade');
		setTimeout(() => root.classList.remove('theme-fade'), 320);
	}
	root.dataset.theme = dark ? 'dark' : 'light';
}

export function setTheme(mode: ThemeMode) {
	theme.mode = mode;
	try {
		if (mode === 'system') localStorage.removeItem(KEY);
		else localStorage.setItem(KEY, mode);
	} catch { /* If it cannot be stored, it only lasts this session */ }
	apply(true);
}

/** One-click light/dark toggle (sidebar button): flips whatever is on screen now */
export const toggleTheme = () => setTheme(theme.dark ? 'light' : 'dark');

if (typeof document !== 'undefined') {
	apply(false);
	media?.addEventListener('change', () => { if (theme.mode === 'system') apply(true); });
	// Another tab changed the theme
	window.addEventListener('storage', (e) => { if (e.key === KEY) { theme.mode = stored(); apply(true); } });
}
