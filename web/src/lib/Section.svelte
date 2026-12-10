<script lang="ts" module>
	// Open/closed state of every settings section, kept per device so the page reopens the way it was left
	const KEY = 'candy-settings-open';
	const read = (): Record<string, boolean> => {
		try {
			const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
			return v && typeof v === 'object' ? v : {};
		} catch { return {}; }
	};
	const openState = $state<Record<string, boolean>>(typeof localStorage === 'undefined' ? {} : read());
	function remember(id: string, open: boolean) {
		openState[id] = open;
		try { localStorage.setItem(KEY, JSON.stringify(openState)); } catch { /* Session-only if storage is unavailable */ }
	}
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';

	let { id, title, hint = '', open: initial = true, children }: { id: string; title: string; hint?: string; open?: boolean; children: Snippet } = $props();
	const open = $derived(openState[id] ?? initial);
	const bodyId = $derived('section-' + id);
</script>

<section class="card section" class:closed={!open} aria-label={title}>
	<h2 class="head">
		<button type="button" aria-expanded={open} aria-controls={bodyId} onclick={() => remember(id, !open)}>
			<span class="title">{title}</span>
			{#if hint && !open}<span class="hint">{hint}</span>{/if}
			<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
		</button>
	</h2>
	{#if open}<div class="body" id={bodyId}>{@render children()}</div>{/if}
</section>

<style>
	.section { padding: 0; }
	.head { margin: 0; font: inherit; }
	.head button { width: 100%; display: flex; align-items: center; gap: 10px; min-height: 56px; padding: 0 20px; text-align: left; border-radius: var(--r-lg); }
	.title { font-size: 20px; font-weight: 500; color: var(--ink); }
	.hint { flex: 1; min-width: 0; font-size: 13px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.head svg { margin-left: auto; flex: none; color: var(--muted); transition: transform var(--dur-fast); }
	.closed .head svg { transform: rotate(-90deg); }
	.head button:focus-visible { outline: 2px solid var(--ink); outline-offset: -2px; }
	.body { display: flex; flex-direction: column; gap: 16px; padding: 0 20px 20px; }
	/* Cards nested inside a section become plain sub-blocks separated by a rule */
	.body > :global(.card) { background: none; border: 0; border-radius: 0; padding: 0; }
	.body > :global(.card + .card) { border-top: 1px solid var(--line); padding-top: 16px; }
	.body :global(.card .h2) { font-size: 16px; }
	@media (max-width: 899px) {
		.head button { min-height: 48px; padding: 0 12px; }
		.title { font-size: 16px; }
		.body { gap: 10px; padding: 0 12px 12px; }
	}
	@media (hover: hover) { .head button:hover .title { text-decoration: underline; text-underline-offset: 3px; } }
</style>
