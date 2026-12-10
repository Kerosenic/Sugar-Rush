// Rainbow jar: completed main tasks the user chose to remember forever (server-synced, cached locally for offline viewing).
// Entries are live links: what is shown always comes from the task in the local store, and an entry whose task is no
// longer a completed main task is hidden right away (the server drops it for good on the next write).
import { api, errorText, type Candy, type Favorite, type Task } from './api.ts';
import { store } from './store.svelte.ts';
import { toast } from './toast.svelte.ts';

const K_FAV = 'candy-favorites';
const DEFAULT_MAX = 80;

const eligible = (t: Task | undefined): t is Task => !!t && !t.deleted_at && t.status === 'done' && t.parent_id == null && !!t.completed_at;

function read(): { list: Favorite[]; max: number } {
	try {
		const v = JSON.parse(localStorage.getItem(K_FAV) ?? 'null');
		if (v && Array.isArray(v.list) && typeof v.max === 'number') return v;
	} catch {
		// Fall through to the empty jar
	}
	return { list: [], max: DEFAULT_MAX };
}

class Favorites {
	// Client-only app (ssr = false), so the cache can be read up front
	list = $state<Favorite[]>(read().list);
	max = $state(read().max);

	/** Entries whose task is still a completed main task, oldest remembered first */
	live = $derived(this.list.filter((f) => eligible(store.tasks[f.task_id])));
	full = $derived(this.live.length >= this.max);

	/** Rainbow candies drawn from the live task (title / tier / size follow edits) */
	candies = $derived.by((): Candy[] =>
		this.live.map((f) => {
			const t = store.tasks[f.task_id]!;
			const subs = Object.values(store.tasks).filter((k) => k.parent_id === t.id && !k.deleted_at).length;
			return { id: t.id, title: t.title, tier: t.tier, subs, completed_at: t.completed_at! };
		})
	);

	private set(list: Favorite[], max = this.max) {
		this.list = list;
		this.max = max;
		try {
			localStorage.setItem(K_FAV, JSON.stringify({ list, max }));
		} catch {
			// Cache only; the server copy is the source of truth
		}
	}

	has(id: string) {
		return this.live.some((f) => f.task_id === id);
	}

	get(id: string) {
		return this.live.find((f) => f.task_id === id);
	}

	/** Show the cached jar at once, then refresh from the server (silent when offline) */
	async refresh() {
		try {
			const r = await api.favorites();
			this.set(r.favorites, r.max);
		} catch {
			// Offline: keep showing the cache
		}
	}

	async add(id: string, added_at?: string) {
		if (this.has(id)) return true;
		const before = this.list;
		this.set([...before.filter((f) => f.task_id !== id), { task_id: id, added_at: added_at ?? new Date().toISOString() }]);
		try {
			// The completion may still be in the offline queue; the server only accepts tasks it knows are done
			if (store.pending) await store.sync();
			const r = await api.remember(id, added_at);
			this.set(r.favorites, r.max);
			return true;
		} catch (e) {
			this.set(before);
			toast.show(errorText(e));
			return false;
		}
	}

	async remove(id: string) {
		const before = this.list;
		const gone = before.find((f) => f.task_id === id);
		this.set(before.filter((f) => f.task_id !== id));
		try {
			const r = await api.forget(id);
			this.set(r.favorites, r.max);
			toast.show('Removed from the rainbow jar', () => void this.add(id, gone?.added_at));
		} catch (e) {
			this.set(before);
			toast.show(errorText(e));
		}
	}

	/** Forget the local cache (after a backup restore); the next refresh reloads it */
	reset() {
		this.set([], DEFAULT_MAX);
		try {
			localStorage.removeItem(K_FAV);
		} catch {
			// Nothing cached
		}
	}
}

export const favorites = new Favorites();
