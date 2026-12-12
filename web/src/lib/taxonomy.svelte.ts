// Tier and flag definitions: names, colors and order, cached in localStorage so the list renders offline.
// The cache is refreshed from /api/taxonomy on startup; mutations return the whole set so the cache stays in step.
import { api, errorText, type FlagDef, type TaxonomyDef, type TierDef } from './api.ts';
import { invalidateJournal } from './time/storage.ts';

/** Tiers are also journal categories (and deleting one moves its entries): drop every cached journal snapshot */
const tiersChanged = () => invalidateJournal({ type: 'config', summaries: true });

const K_TAXONOMY = 'candy-taxonomy';
/** Same as the server defaults, used before the first successful load */
const FALLBACK: TaxonomyDef = {
	tiers: [
		{ id: 1, name: 'BREAK', color: '#ffb3f0', pos: 1 },
		{ id: 2, name: 'ACADEMICS/WORK', color: '#b9a8f0', pos: 2 },
		{ id: 3, name: 'CONNECTION', color: '#b3d4ff', pos: 3 },
		{ id: 4, name: 'CREATION', color: '#9ff0f5', pos: 4 },
		{ id: 5, name: 'SELF-CARE', color: '#c4f5b3', pos: 5 },
		{ id: 6, name: 'EXERCISE', color: '#fff5a8', pos: 6 },
		{ id: 7, name: 'OTHER', color: '#ffcc99', pos: 7 },
		{ id: 8, name: 'LEARNING', color: '#f5a3c4', pos: 8 }
	],
	flags: [
		{ id: 'important', name: 'Important', color: '#d93848', pos: 1 },
		{ id: 'star', name: 'Starred', color: '#e8b021', pos: 2 }
	]
};

function cached(): TaxonomyDef {
	try {
		const raw = localStorage.getItem(K_TAXONOMY);
		const v = raw ? (JSON.parse(raw) as TaxonomyDef) : null;
		if (v && Array.isArray(v.tiers) && Array.isArray(v.flags)) return v;
	} catch {
		// Fall through to the defaults
	}
	return FALLBACK;
}
function store(v: TaxonomyDef) {
	try {
		localStorage.setItem(K_TAXONOMY, JSON.stringify(v));
	} catch {
		// A full quota only costs the cache; the in-memory state is unaffected
	}
}

class Taxonomy {
	tiers = $state<TierDef[]>([]);
	flags = $state<FlagDef[]>([]);
	error = $state('');
	private started = false;

	constructor() {
		const v = typeof localStorage === 'undefined' ? FALLBACK : cached();
		this.tiers = v.tiers;
		this.flags = v.flags;
	}

	private apply(v: TaxonomyDef) {
		this.tiers = v.tiers;
		this.flags = v.flags;
		store(v);
	}

	/** Refresh once per page load; offline keeps the cache */
	async load() {
		if (this.started) return;
		this.started = true;
		try {
			this.apply(await api.taxonomy());
			this.error = '';
		} catch (e) {
			this.error = errorText(e);
			this.started = false;
		}
	}

	/** Force a refresh, e.g. after a backup restore replaced the definitions */
	reload() {
		this.started = false;
		return this.load();
	}

	tier(id: number | null): TierDef | undefined {
		return id == null ? undefined : this.tiers.find((t) => t.id === id);
	}
	flag(id: string | null): FlagDef | undefined {
		return id == null ? undefined : this.flags.find((f) => f.id === id);
	}
	tierName(id: number | null): string {
		return this.tier(id)?.name ?? (id == null ? '' : `T${id}`);
	}
	tierColor(id: number | null): string {
		return this.tier(id)?.color ?? '#d6c2f7';
	}
	flagName(id: string | null): string {
		return this.flag(id)?.name ?? '';
	}
	flagColor(id: string | null): string {
		return this.flag(id)?.color ?? '#8d99ae';
	}
	/** Sort rank of a tier: configured order first, no tier after every tier, unknown ids last */
	rank(id: number | null): number {
		if (id == null) return this.tiers.length + 1;
		const i = this.tiers.findIndex((t) => t.id === id);
		return i < 0 ? this.tiers.length + 2 : i;
	}

	createTier(name: string, color: string) {
		return api.createTier({ name, color }).then((v) => { this.apply(v); tiersChanged(); });
	}
	updateTier(id: number, fields: { name: string; color: string }) {
		return api.updateTier(id, fields).then((v) => { this.apply(v); tiersChanged(); });
	}
	removeTier(id: number) {
		return api.removeTier(id).then((v) => { this.apply(v); tiersChanged(); });
	}
	createFlag(name: string, color: string) {
		return api.createFlag({ name, color }).then((v) => this.apply(v));
	}
	updateFlag(id: string, fields: { name: string; color: string }) {
		return api.updateFlag(id, fields).then((v) => this.apply(v));
	}
	removeFlag(id: string) {
		return api.removeFlag(id).then((v) => this.apply(v));
	}
}

export const taxonomy = new Taxonomy();
