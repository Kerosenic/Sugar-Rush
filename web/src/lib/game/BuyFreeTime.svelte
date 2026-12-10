<script lang="ts">
	// Turn points into bought free time: a slider in 5-minute steps up to what the committed balance covers (max 600)
	import { BUY_STEP_MIN, gameStore } from './game.svelte.ts';
	import { wallet } from './wallet.svelte.ts';

	let { bought }: { bought?: (minutes: number) => void } = $props();

	let chosen = $state(BUY_STEP_MIN);
	const max = $derived(gameStore.affordableMin);
	const minutes = $derived(Math.max(BUY_STEP_MIN, Math.min(chosen, max)));
	const can = $derived(max >= BUY_STEP_MIN);
	const cost = $derived((minutes * gameStore.priceMilli) / 1000);
	const costText = $derived(Number.isInteger(cost) ? String(cost) : cost.toFixed(1));

	function buy() {
		if (!can || !wallet.buy(minutes)) return;
		chosen = BUY_STEP_MIN;
		bought?.(minutes);
	}
</script>

<div class="buy" data-testid="buy-free-time">
	{#if can}
		<label class="row">
			<span class="label">Free time</span>
			<input type="range" aria-label="Minutes of free time" min={BUY_STEP_MIN} max={max} step={BUY_STEP_MIN} value={minutes}
				oninput={(e) => (chosen = Number(e.currentTarget.value))}/>
			<span class="min">{minutes} min</span>
		</label>
		<div class="row">
			<span class="cost">Costs {costText} pts</span>
			<span class="spacer"></span>
			<button type="button" class="btn sm" onclick={buy}>Buy</button>
		</div>
	{:else}
		<div class="row">
			<span class="cost">Finish tasks to earn more</span>
			<span class="spacer"></span>
			<button type="button" class="btn sm" disabled>Buy</button>
		</div>
	{/if}
</div>

<style>
	.buy { display: grid; gap: 8px; }
	.row { gap: 10px; }
	.label, .cost { font-size: 13px; color: var(--muted); }
	.min { font-size: 14px; font-variant-numeric: tabular-nums; min-width: 4.5em; text-align: right; }
	input[type=range] { flex: 1; min-width: 0; accent-color: var(--ink); }
</style>
