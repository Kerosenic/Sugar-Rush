<script lang="ts">
	import PixelIcon from '#lib/PixelIcon.svelte';
	// Collapsible explanation of game mode, written with the live settings so the numbers always match.
	// Open on the first visit; the open/closed choice is remembered per device.
	import { BUY_STEP_MIN, gameStore, K_HOWTO } from './game.svelte.ts';

	const read = () => {
		try { return localStorage.getItem(K_HOWTO) !== 'closed'; } catch { return true; }
	};
	let open = $state(read());

	function toggle() {
		open = !open;
		try { localStorage.setItem(K_HOWTO, open ? 'open' : 'closed'); } catch { /* Session-only if storage is unavailable */ }
	}

	const s = $derived(gameStore.settings);
	const pts = (n: number) => `${n} ${n === 1 ? 'pt' : 'pts'}`;
</script>

<section class="card how" aria-label="How it works" data-testid="how-it-works">
	<h2 class="head">
		<button type="button" aria-expanded={open} aria-controls="how-body" onclick={toggle}>
			<span class="title">How it works</span>
			<PixelIcon name="chevron-down" size={18} class={!open ? 'closed' : ''} />
		</button>
	</h2>
	{#if open}
		<dl id="how-body">
			<dt>Earn</dt>
			<dd>Finish a task → its points (badge on the row; tap to change, default {pts(s.default_points)}). Each subtask → +{s.subtask_bonus}. Every minute of focus/work → +{s.work_rate}.</dd>
			<dt>Buy</dt>
			<dd>Use the slider to turn points into free time ({pts(s.price_per_min)} = 1 min, {BUY_STEP_MIN}-min steps).</dd>
			<dt>Breaks</dt>
			<dd>A short break right after a finished focus is free. Long breaks and Break-mode stopwatch use your free time — it counts down under the timer.</dd>
			<dt>Running out</dt>
			<dd>When free time hits 0 the break pauses with a chime; buy more or go back to work.</dd>
			<dt>New day</dt>
			<dd>Points refresh every day: at most {pts(s.carry_cap)} carry over from yesterday, the rest expire.</dd>
			<dt>Fair play</dt>
			<dd>Unchecking or deleting a task takes its points back.</dd>
		</dl>
	{/if}
</section>

<style>
	.how { padding: 0; }
	.head { margin: 0; font: inherit; }
	.head button { width: 100%; display: flex; align-items: center; gap: 10px; min-height: 56px; padding: 0 20px; text-align: left; border-radius: var(--r-lg); }
	.title { font-size: 20px; font-weight: 500; }
	.head :global(svg) { margin-left: auto; flex: none; color: var(--muted); transition: transform var(--dur-fast); }
	.head :global(svg.closed) { transform: rotate(-90deg); }
	.head button:focus-visible { outline: 2px solid var(--ink); outline-offset: -2px; }
	dl { display: grid; grid-template-columns: max-content 1fr; gap: 10px 16px; margin: 0; padding: 0 20px 20px; font-size: 14px; }
	dt { font-weight: 600; }
	dd { margin: 0; color: var(--muted); }
	@media (max-width: 899px) {
		.head button { min-height: 48px; padding: 0 12px; }
		.title { font-size: 16px; }
		dl { grid-template-columns: 1fr; gap: 2px; padding: 0 12px 12px; }
		dd + dt { margin-top: 8px; }
	}
</style>
