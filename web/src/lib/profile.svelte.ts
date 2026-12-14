// Display name on the sidebar profile card. A per-device preference in localStorage (there are no user accounts).
const KEY = 'candy-profile-name';
export const DEFAULT_NAME = 'Player';
export const NAME_MAX = 24;

const stored = (): string => {
	try { return localStorage.getItem(KEY)?.trim() || DEFAULT_NAME; } catch { return DEFAULT_NAME; }
};

export const profile = $state({ name: typeof localStorage === 'undefined' ? DEFAULT_NAME : stored() });

/** Saves a new name; blank falls back to the default */
export function setProfileName(name: string) {
	const v = name.trim().slice(0, NAME_MAX);
	profile.name = v || DEFAULT_NAME;
	try {
		if (v && v !== DEFAULT_NAME) localStorage.setItem(KEY, v);
		else localStorage.removeItem(KEY);
	} catch { /* Session-only if storage is unavailable */ }
}

if (typeof window !== 'undefined') {
	window.addEventListener('storage', (e) => { if (e.key === KEY) profile.name = stored(); });
}
