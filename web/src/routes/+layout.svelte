<script lang="ts">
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
			<div class="brand">Sugar Rush
				<button class="theme" onclick={toggleTheme} aria-label={theme.dark ? 'Switch to light' : 'Switch to dark'} title={theme.dark ? 'Switch to light' : 'Switch to dark'}>
					{#if theme.dark}
						<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/></svg>
					{:else}
						<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>
					{/if}
				</button>
			</div>
			{#each visibleNav() as n (n.href)}
				<a href={n.href} class:on={active(n.href)}>
					<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
						{#each n.paths as d}<path {d} />{/each}
					</svg>
					<span class="text">
						<span>{n.label}</span>
						{#if n.game}<b class="bal" class:neg={balance < 0} data-testid="nav-balance" title="Points">{fmtWhole(balance)}</b>{/if}
					</span>
				</a>
			{/each}
			{#if showStatus}
				<div class="sync" class:off={!store.online}>
					<i></i><span>{status}</span>
				</div>
			{/if}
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
	aside { position: fixed; z-index: 10; bottom: 0; left: 0; right: 0; display: flex; justify-content: space-around; background: var(--card); border-top: 1px solid var(--line); padding: 8px 8px calc(8px + env(safe-area-inset-bottom)); }
	aside a { display: flex; flex-direction: column; align-items: center; gap: 2px; font-size: 11px; color: var(--faint); padding: 4px 16px; position: relative; }
	aside a.on { color: var(--ink); }
	@media (max-width: 899px) { aside a { flex: 1; padding: 4px 0; } }
	aside a.on::before { content: ''; position: absolute; top: -9px; width: 28px; height: 3px; border-radius: 2px; background: var(--pink); }
	.brand { display: none; }
	.text { display: contents; }
	/* Points chip: a small pill on the Game icon on phones, under the label on the sidebar */
	.bal { position: absolute; top: -2px; left: calc(50% + 4px); min-width: 18px; height: 16px; padding: 0 5px; border-radius: 999px; background: var(--pink); color: var(--on-pink); font-size: 10px; font-weight: 600; line-height: 16px; text-align: center; font-variant-numeric: tabular-nums; }
	.bal.neg { background: var(--pink-soft); color: var(--pink-ink); }
	.sync { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); }
	.sync i { width: 7px; height: 7px; border-radius: 50%; background: var(--pink); }
	.sync.off i { background: var(--muted); }
	.sync.top { justify-content: flex-end; margin-bottom: 6px; }
	aside .sync { display: none; }
	@media (min-width: 900px) {
		aside { top: 0; right: auto; width: 220px; flex-direction: column; justify-content: flex-start; gap: 4px; border-top: 0; border-right: 1px solid var(--line); padding: 28px 16px; }
		aside a { flex-direction: row; gap: 12px; font-size: 15px; padding: 12px 14px; border-radius: 14px; color: var(--muted); }
		aside a.on { background: var(--ink); color: var(--on-ink); }
		aside a.on::before { display: none; }
		.text { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; min-width: 0; }
		.bal { position: static; height: 18px; line-height: 18px; font-size: 11px; padding: 0 7px; }
		.brand { display: flex; align-items: center; justify-content: space-between; font-size: 22px; font-weight: 600; padding: 0 4px 24px 14px; }
		.theme { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; color: var(--muted); transition: background-color var(--dur-fast), color var(--dur-fast); }
		.theme:hover { background: var(--soft); color: var(--ink); }
		aside .sync { display: flex; margin-top: auto; padding: 0 14px; }
		.sync.top { display: none; }
		main { margin-left: calc(220px + max(0px, (100vw - 220px - 960px) / 2)); margin-right: auto; padding: 40px 40px 60px; }
	}
</style>
