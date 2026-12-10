// Custom heatmap colors, one set per theme (light defaults are too pale for dark and vice versa).
// A per-device preference in localStorage; a missing level falls back to the --heat-N default in app.css.
const KEY = 'candy-heat-colors';
export const HEAT_LEVELS = 5;

type Palette = Record<number, string>;
type Stored = { light: Palette; dark: Palette };

const HEX = /^#[0-9a-f]{6}$/i;
const clean = (v: unknown): Palette => {
	const out: Palette = {};
	if (v && typeof v === 'object') {
		for (const [k, c] of Object.entries(v)) {
			const i = Number(k);
			if (Number.isInteger(i) && i >= 0 && i < HEAT_LEVELS && typeof c === 'string' && HEX.test(c)) out[i] = c;
		}
	}
	return out;
};

const read = (): Stored => {
	try {
		const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
		return { light: clean(v?.light), dark: clean(v?.dark) };
	} catch { return { light: {}, dark: {} }; }
};

export const heatColors = $state<Stored>(typeof localStorage === 'undefined' ? { light: {}, dark: {} } : read());

const save = () => {
	try { localStorage.setItem(KEY, JSON.stringify(heatColors)); } catch { /* Session-only if storage is unavailable */ }
};

export function setHeatColor(dark: boolean, level: number, color: string) {
	if (!HEX.test(color) || level < 0 || level >= HEAT_LEVELS) return;
	heatColors[dark ? 'dark' : 'light'][level] = color;
	save();
}

export function resetHeatColors(dark: boolean) {
	heatColors[dark ? 'dark' : 'light'] = {};
	save();
}

if (typeof window !== 'undefined') {
	// Another tab changed the colors
	window.addEventListener('storage', (e) => {
		if (e.key !== KEY) return;
		const v = read();
		heatColors.light = v.light;
		heatColors.dark = v.dark;
	});
}
