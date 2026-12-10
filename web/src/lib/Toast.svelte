<script lang="ts">
	// Mounted once globally (in the layout). The popover puts it in the top layer, so a sheet's backdrop cannot cover it.
	import { toast } from './toast.svelte.ts';
	let el = $state<HTMLDivElement>();
	$effect(() => {
		if (!el || !toast.msg) return;
		// Every new toast re-enters the top layer so it stays above sheets opened later
		void toast.seq;
		if (el.matches(':popover-open')) el.hidePopover();
		el.showPopover();
	});
</script>

{#if toast.msg}
	<div class="toast pop" popover="manual" role="status" data-testid="toast" bind:this={el}>
		<span>{toast.msg}</span>
		{#if toast.undo}
			<button data-testid="toast-undo" onclick={() => toast.runUndo()}>Undo</button>
		{/if}
	</div>
{/if}

<style>
	/* Phone: floats above the bottom bar; desktop: bottom right, clear of the sidebar */
	.toast { position: fixed; inset: auto 16px calc(76px + env(safe-area-inset-bottom)); margin: 0; overflow: visible; display: flex; align-items: center; gap: 12px; padding: 6px 8px 6px 20px; min-height: 52px; --fill: var(--ink); --frame: var(--fill); border: var(--px) solid transparent; background: var(--pxr); color: var(--on-ink); font-size: 15px; }
	.toast span { flex: 1; min-width: 0; }
	button { height: 40px; padding: 0 18px; --fill: var(--pink); --px: 2px; --frame: var(--fill); border: var(--px) solid transparent; background: var(--pxr); color: var(--on-pink); font-size: 14px; font-weight: 500; }
	/* Moves to the top while a bottom drawer is open so it does not block the drawer's buttons */
	:global(html:has(dialog[open])) .toast { top: calc(8px + env(safe-area-inset-top)); bottom: auto; }
	@media (min-width: 900px) {
		.toast, :global(html:has(dialog[open])) .toast { top: auto; left: auto; right: 32px; bottom: 32px; width: 360px; }
	}
</style>
