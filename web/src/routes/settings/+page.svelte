<script lang="ts">
	import PixelIcon from '#lib/PixelIcon.svelte';
	import { api, errorText } from '#lib/api.ts';
	import { store } from '#lib/store.svelte.ts';
	import { favorites } from '#lib/favorites.svelte.ts';
	import { offlineDays } from '#lib/offline-days.svelte.ts';
	import { outbox } from '#lib/time/outbox.svelte.ts';
	import Preferences from '#lib/time/Preferences.svelte';
	import Categories from '#lib/time/Categories.svelte';
	import TagManager from '#lib/time/TagManager.svelte';
	import BucketManager from '#lib/time/BucketManager.svelte';
	import TaxonomySetup from '#lib/TaxonomySetup.svelte';
	import { taxonomy } from '#lib/taxonomy.svelte.ts';
	import { loadConfig } from '#lib/time/cache.ts';
	import { theme, setTheme, type ThemeMode } from '#lib/theme.svelte.ts';
	import { NAV, nav, setNavVisible } from '#lib/nav.svelte.ts';
	import Section from '#lib/Section.svelte';
	import { showPrefs, setShow } from '#lib/ui.svelte.ts';
	import { gameStore } from '#lib/game/game.svelte.ts';
	import { repeats, startRepeat, stopRepeat, templateOf } from '#lib/repeat.svelte.ts';
	const MODES: [ThemeMode, string][] = [['system', 'Follow system'], ['light', 'Light'], ['dark', 'Dark']];

	let msg = $state('');
	let err = $state('');
	let pending = $state<unknown>(null);
	const unsynced = $derived(store.pending + outbox.items.length);
	// Open top-level tasks that are not already a repeat template or one of its copies
	const repeatable = $derived([...store.roots(false), ...store.roots(true)].filter((t) => !templateOf(t)));
	let preview = $state<{ incoming?: number; current?: number; time_entries?: number | null; game_events?: number | null } | null>(null);
	let initialConfig: ReturnType<typeof loadConfig> | undefined;
	const loadInitialConfig = () => initialConfig ??= loadConfig();
	let settingsVersion = $state(0);

	async function exportJson() {
		err = '';
		try {
			const data = await api.exportBackup();
			const a = document.createElement('a');
			a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
			a.download = `sugar-rush-backup-${new Date().toISOString().slice(0, 10)}.json`;
			a.click();
			URL.revokeObjectURL(a.href);
			msg = 'Exported';
		} catch (e) {
			err = errorText(e);
		}
	}

	async function pick(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		preview = null;
		pending = null;
		msg = err = '';
		if (!f) return;
		try {
			const json = JSON.parse(await f.text());
			const r = await api.importBackup(json, true);
			pending = json;
			preview = r;
		} catch (e) {
			err = e instanceof SyntaxError ? 'The file is not valid JSON' : errorText(e);
		}
	}

	async function confirmImport() {
		if (!pending) return;
		try {
			const r = await api.importBackup(pending, false);
			initialConfig = undefined;
			settingsVersion++;
			store.reset();
			gameStore.reset();
			favorites.reset();
			offlineDays.reset();
			void taxonomy.reload();
			await store.sync();
			void gameStore.refresh();
			void favorites.refresh();
			void offlineDays.refresh();
			msg = `Restored ${r.imported} tasks`;
			pending = null;
			preview = null;
		} catch (e) {
			err = errorText(e);
		}
	}

</script>

<div class="stack page">
	<header><h1 class="h1">Settings</h1></header>
	<Section id="game" title="Game mode" hint={gameStore.enabled ? 'On' : 'Off'}>
		<label class="toggle">
			<PixelIcon name="star" size={20} />
			<span>Game mode</span>
			<input type="checkbox" role="switch" data-testid="game-toggle" checked={gameStore.enabled} onchange={(e) => gameStore.saveSettings({ enabled: e.currentTarget.checked })}/>
		</label>
		<p class="label">Earn points by finishing tasks and focusing; spend them on free time for breaks.</p>
		<a class="link" href="/game">How it works →</a>
	</Section>

	<Section id="appearance" title="Appearance" hint={MODES.find(([m]) => m === theme.mode)?.[1]}>
		<div class="seg" role="group" aria-label="Theme">
			{#each MODES as [mode, label]}<button aria-pressed={theme.mode === mode} onclick={() => setTheme(mode)}>{label}</button>{/each}
		</div>
	</Section>

	<Section id="visibility" title="Visibility" hint="Choose which tabs and features show">
		<h3 class="sub">Tabs</h3>
		<p class="label">Hidden tabs stay reachable by link. Settings always shows.</p>
		<div class="toggles">
			{#each NAV.filter((n) => !n.fixed && !n.game) as n (n.href)}
				<label class="toggle">
					<PixelIcon name={n.icon} size={20} />
					<span>{n.label}</span>
					<input type="checkbox" role="switch" checked={!nav.hidden.includes(n.href)} onchange={(e) => setNavVisible(n.href, e.currentTarget.checked)}/>
				</label>
			{/each}
		</div>
		<h3 class="sub">Features</h3>
		<p class="label">Hide extras you find distracting. History covers the jar's completion timeline and the Game points history. Completed tasks covers the "Completed today" card and done subtasks on the To-do page. Offline jars shows a grey card for days called offline instead of skipping them.</p>
		<div class="toggles">
			<label class="toggle">
				<PixelIcon name="jar" size={20} />
				<span>Shake jar button</span>
				<input type="checkbox" role="switch" data-testid="shake-toggle" checked={showPrefs.shake} onchange={(e) => setShow('shake', e.currentTarget.checked)}/>
			</label>
			<label class="toggle">
				<PixelIcon name="logs" size={20} />
				<span>History</span>
				<input type="checkbox" role="switch" data-testid="history-toggle" checked={showPrefs.history} onchange={(e) => setShow('history', e.currentTarget.checked)}/>
			</label>
			<label class="toggle">
				<PixelIcon name="check" size={20} />
				<span>Completed tasks in To-do</span>
				<input type="checkbox" role="switch" data-testid="completed-toggle" checked={showPrefs.completed} onchange={(e) => setShow('completed', e.currentTarget.checked)}/>
			</label>
			<label class="toggle">
				<PixelIcon name="moon" size={20} />
				<span>Offline jars</span>
				<input type="checkbox" role="switch" data-testid="offline-card-toggle" checked={showPrefs.offlineCard} onchange={(e) => setShow('offlineCard', e.currentTarget.checked)}/>
			</label>
			{#if gameStore.enabled}
				<label class="toggle">
					<PixelIcon name="time" size={20} />
					<span>Free time in sidebar</span>
					<input type="checkbox" role="switch" data-testid="free-time-toggle" checked={showPrefs.freeTime} onchange={(e) => setShow('freeTime', e.currentTarget.checked)}/>
				</label>
			{/if}
		</div>
	</Section>

	<Section id="repeat" title="Repeat" open={false} hint={repeats.list.length ? `${repeats.list.length} daily` : 'Repeat tasks every day'}>
		<p class="label">A task set to repeat is added to your list again every new day. Settings are kept on this device. A new copy waits while the previous one is still open.</p>
		<div class="toggles" data-testid="repeat-list">
			{#each repeats.list as r (r.id)}
				<div class="toggle repeat-row">
					<i class="dot" style:background={r.tier == null ? 'transparent' : taxonomy.tierColor(r.tier)}></i>
					<span>{r.title}</span>
					<button class="btn ghost sm on" aria-pressed="true" onclick={() => stopRepeat(r.id)}>Repeating ✓</button>
				</div>
			{/each}
			{#each repeatable as t (t.id)}
				<div class="toggle repeat-row">
					<i class="dot" style:background={t.tier == null ? 'transparent' : taxonomy.tierColor(t.tier)}></i>
					<span>{t.title}</span>
					<button class="btn ghost sm" aria-pressed="false" onclick={() => startRepeat(t)}>Repeat for all days</button>
				</div>
			{/each}
			{#if !repeats.list.length && !repeatable.length}
				<p class="label">Add a task on the To do page first.</p>
			{/if}
		</div>
	</Section>

	{#key settingsVersion}
		<Section id="tasks" title="Tasks" hint="Tiers and flags">
			<TaxonomySetup/>
		</Section>
		<Section id="logs" title="Logs" hint="Time settings, categories, buckets and tags">
			<Preferences {loadInitialConfig}/>
			<Categories {loadInitialConfig}/>
			<BucketManager {loadInitialConfig}/>
			<TagManager {loadInitialConfig}/>
		</Section>
	{/key}

	{#if msg}<div class="notice ok">{msg}</div>{/if}
	{#if err}<div class="notice warn">{err}</div>{/if}

	<Section id="data" title="Data" hint="Export and restore backups">
		<div class="label">A backup holds tasks, tiers and flags, the time log, review tags, time settings and game mode (points, settings and history). Preview what gets replaced before importing.</div>
		<div class="row wrap-row">
			<button class="btn ghost sm" onclick={exportJson}>Export JSON</button>
			<label class="btn ghost sm">Choose backup file<input type="file" accept="application/json,.json" onchange={pick} hidden /></label>
		</div>
		{#if preview}
			<div class="notice">This replaces the current {preview.current} tasks (open + done) with {preview.incoming}.</div>
			<div class="notice">{preview.time_entries == null ? 'An older backup restores tasks only and keeps the existing time log.' : 'Also replaces the whole time log, tags and time settings, importing ' + preview.time_entries + ' entries.'}</div>
			<div class="notice">{preview.game_events == null ? 'This backup has no game data; current points and history stay as they are.' : 'Also replaces game mode settings and points history, importing ' + preview.game_events + ' entries.'}</div>
			<button class="btn pink sm" onclick={confirmImport}>Confirm replace</button>
		{/if}
	</Section>

	<Section id="account" title="Account" hint={store.online ? 'Online' : 'Offline'}>
		<div class="label">Unsynced changes: {unsynced} · {store.online ? 'Online' : 'Offline'}</div>
	</Section>
</div>

<style>
	.label { margin: 0; }
	.sub { margin: 8px 0 0; font-family: var(--font-pixel); font-size: 13px; font-weight: 400; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }
	.sub:first-child { margin-top: 0; }
	.seg { align-self: start; }
	.toggles { display: grid; }
	.toggle { display: flex; align-items: center; gap: 12px; min-height: 48px; border-top: 1px solid var(--line); cursor: pointer; color: var(--ink); }
	.toggle :global(svg) { color: var(--muted); flex: none; }
	.toggle span { flex: 1; font-size: 15px; }
	.toggle input { appearance: none; flex: none; width: 40px; height: 24px; --fill: var(--line); --px: 2px; --frame: var(--fill); border: var(--px) solid transparent; background: var(--pxr); position: relative; cursor: pointer; transition: background-color var(--dur-fast); }
	.toggle input::after { content: ''; position: absolute; top: 1px; left: 1px; width: 18px; height: 18px; --px: 2px; clip-path: var(--pxclip); background: var(--card); transition: transform var(--dur-fast); }
	.toggle input:checked { --fill: var(--ink); }
	.toggle input:checked::after { transform: translateX(16px); }
	.repeat-row { cursor: default; }
	.repeat-row span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
	.repeat-row .dot { width: 10px; height: 10px; clip-path: var(--notch1); flex: none; box-shadow: inset 0 0 0 1px #0000002a; }
	.repeat-row .btn { flex: none; }
	.repeat-row .on { --fill: var(--card); --frame: var(--fill); color: var(--pink-ink); }
	.link { align-self: start; font-size: 14px; color: var(--pink-ink); font-weight: 500; }
	.link:hover { text-decoration: underline; text-underline-offset: 3px; }
	.toggle input:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
</style>
