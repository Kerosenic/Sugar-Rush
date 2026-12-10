<script lang="ts">
	import PixelIcon from '#lib/PixelIcon.svelte';
	import '../app.css';
	import { version } from '$app/env';
	import { page } from '$app/state';
	import { untrack } from 'svelte';
	import { onDestroy } from 'svelte';
	import { store } from '#lib/store.svelte.ts';
	import { taxonomy } from '#lib/taxonomy.svelte.ts';
	import { initRepeats } from '#lib/repeat.svelte.ts';
	import { outbox } from '#lib/time/outbox.svelte.ts';
	import { focusStore } from '#lib/focus/timer.svelte.ts';
	import { gameStore } from '#lib/game/game.svelte.ts';
	import { wallet } from '#lib/game/wallet.svelte.ts';
	import { fmtWhole } from '#lib/game/client.ts';
	import Toast from '#lib/Toast.svelte';
	import Sheet from '#lib/Sheet.svelte';
	import TaskDetail from '#lib/TaskDetail.svelte';
	import { openTask, closeTask } from '#lib/task-sheet.ts';
	import { theme, toggleTheme } from '#lib/theme.svelte.ts';
	import { visibleNav } from '#lib/nav.svelte.ts';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	let ready = $state(false);


	const active = (href: string) => (href === '/' ? page.url.pathname === '/' : page.url.pathname.startsWith(href));

	// Initialization must sit inside untrack: store.init() reads store.syncing ($state) and writes it,
	// and if $effect tracked it the effect would invalidate itself, spinning a sync loop dozens of times a second.
	let started = false;
	$effect(() => {
		if (started) return;
		started = true;
		untrack(() => {
			// Local-first: render from the cache right away, sync runs in the background
			const stop = store.init();
			void taxonomy.load();
			ready = true;
			onDestroy(stop);
			onDestroy(initRepeats());
		});
	});

	$effect(() => {
		if (import.meta.env.DEV || typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !window.isSecureContext) return;
		navigator.serviceWorker.register(`/sw.js?v=${encodeURIComponent(version)}`, { updateViaCache: 'none' }).catch(() => {});
	});

	$effect(() => {
		if (ready) return untrack(() => outbox.start());
	});

	// Game first (the timer reads its cached bought time), then the timer: started once for the whole app,
	// so the bought-time chime and live work points keep working on every page
	let timersStarted = false;
	$effect(() => {
		if (!ready || timersStarted) return;
		timersStarted = true;
		return untrack(() => {
			const stopGame = gameStore.start();
			const stopFocus = focusStore.start();
			return () => { stopFocus(); stopGame(); timersStarted = false; };
		});
	});

	// Only shows something when offline or with pending changes; otherwise takes no space
	const pending = $derived(store.pending + outbox.items.length);
	const status = $derived(!store.online ? (pending ? `Offline · ${pending} pending` : 'Offline') : pending ? `${pending} pending` : '');
	const showStatus = $derived(!!status);
	// Whole points on the Game tab: committed balance plus live and unsent work points
	const balance = $derived(wallet.shownBalance());
</script>

<svelte:head>
	<title>Sugar Rush</title>
</svelte:head>

{#if ready}
	<div class="shell">
		<aside>
			<div class="brand">Sugar Rush</div>
			{#each visibleNav() as n (n.href)}
				<a href={n.href} class:on={active(n.href)}>
					<PixelIcon name={n.icon} size={22} />
					<span class="text">
						<span>{n.label}</span>
						{#if n.game}<b class="bal" class:neg={balance < 0} data-testid="nav-balance" title="Points">{fmtWhole(balance)}</b>{/if}
					</span>
				</a>
			{/each}
			<div class="foot">
				{#if showStatus}
					<div class="sync" class:off={!store.online}>
						<i></i><span>{status}</span>
					</div>
				{/if}
				<button class="theme" onclick={toggleTheme} aria-label={theme.dark ? 'Switch to light' : 'Switch to dark'} title={theme.dark ? 'Switch to light' : 'Switch to dark'}>
					{#if theme.dark}
						<PixelIcon name="sun" size={18} />
					{:else}
						<PixelIcon name="moon" size={18} />
					{/if}
				</button>
			</div>
		</aside>
		<main>
			{#if showStatus}
				<div class="sync top" class:off={!store.online}><i></i><span>{status}</span></div>
			{/if}
			{@render children()}
		</main>
	</div>
	{#if page.state.taskSheet}
		{@const sheetTask = store.tasks[page.state.taskSheet]}
		{#key page.state.taskSheet}
			<Sheet title={sheetTask && !sheetTask.parent_id ? 'Task details' : 'Subtask details'} close={closeTask} wide>
				<TaskDetail id={page.state.taskSheet} open={openTask} removed={closeTask} />
			</Sheet>
		{/key}
	{/if}
{/if}
<Toast />

<style>
	.shell { min-height: 100dvh; }
	main { max-width: 960px; margin: 0 auto; padding: 10px 10px 88px; }
	aside { position: fixed; z-index: 10; bottom: 0; left: 0; right: 0; display: flex; justify-content: space-around; background: var(--card); border-top: var(--px) solid var(--line); padding: 8px 8px calc(8px + env(safe-area-inset-bottom)); }
	aside a { display: flex; flex-direction: column; align-items: center; gap: 2px; font-family: var(--font-pixel); font-size: 12px; color: var(--faint); padding: 4px 16px; position: relative; }
	aside a.on { color: var(--ink); }
	@media (max-width: 899px) { aside a { flex: 1; padding: 4px 0; } }
	aside a.on::before { content: ''; position: absolute; top: -11px; width: 28px; height: 4px; border-radius: 0; background: var(--pink); }
	.brand, .foot { display: none; }
	.text { display: contents; }
	/* Points chip: a small pill on the Game icon on phones, under the label on the sidebar */
	.bal { position: absolute; font-family: var(--font-pixel); top: -2px; left: calc(50% + 4px); min-width: 18px; height: 16px; padding: 0 5px; --px: 2px; clip-path: var(--pxclip); background: var(--pink); color: var(--on-pink); font-size: 10px; font-weight: 600; line-height: 16px; text-align: center; font-variant-numeric: tabular-nums; }
	.bal.neg { background: var(--pink-soft); color: var(--pink-ink); }
	.sync { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); }
	.sync i { width: 7px; height: 7px; clip-path: var(--notch1); background: var(--pink); }
	.sync.off i { background: var(--muted); }
	.sync.top { justify-content: flex-end; margin-bottom: 6px; }
	aside .sync { display: none; }
	@media (min-width: 900px) {
		aside { top: 0; right: auto; width: 220px; flex-direction: column; justify-content: flex-start; gap: 4px; border-top: 0; border-right: var(--px) solid var(--line); padding: 28px 16px; }
		aside a { flex-direction: row; gap: 12px; font-size: 17px; padding: 12px 14px; color: var(--muted); --fill: transparent; --frame: var(--fill); border: var(--px) solid transparent; background: var(--pxr); }
		/* Pink accent painted over the frame's left edge (same geometry as that --pxr layer) so it sits flush with the outside */
		aside a.on { --fill: var(--ink); color: var(--on-ink); background: linear-gradient(var(--pink) 0 0) left 0 top calc(3 * var(--px)) / var(--px) calc(100% - 6 * var(--px)) no-repeat border-box, var(--pxr); }
		aside a:not(.on):hover { --fill: var(--soft); color: var(--ink); }
		aside a.on::before { display: none; }
		.text { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; min-width: 0; }
		.bal { position: static; height: 18px; line-height: 18px; font-size: 11px; padding: 0 7px; }
		.brand { display: block; font-family: var(--font-pixel); font-size: 26px; line-height: 1.2; padding: 0 14px 24px; }
		/* Sidebar footer: sync status on the left, theme toggle pinned bottom right */
		.foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: auto; padding: 0 0 0 14px; }
		.foot .theme { margin-left: auto; }
		.theme { width: 36px; height: 36px; display: grid; place-items: center; color: var(--muted); transition: background-color var(--dur-fast), color var(--dur-fast); --fill: transparent; --px: 2px; --frame: var(--fill); border: var(--px) solid transparent; background: var(--pxr); }
		.theme:hover { --fill: var(--soft); color: var(--ink); }
		aside .sync { display: flex; }
		.sync.top { display: none; }
		main { margin-left: calc(220px + max(0px, (100vw - 220px - 960px) / 2)); margin-right: auto; padding: 40px 40px 60px; }
	}
</style>
