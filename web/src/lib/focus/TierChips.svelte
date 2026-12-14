<script lang="ts">
	// Horizontal tier picker over the task tiers: None + tiers. Tiers are edited in Settings → Tiers.
	// While a task is picked the run follows its tier; picking another chip lets go of the task.
	import type { TierDef } from '#lib/api.ts';
	let { tiers, selected, locked = false, disabled = false, select }: {
		tiers: TierDef[]; selected: number | null; locked?: boolean; disabled?: boolean;
		select: (id: number | null) => void;
	} = $props();
</script>

<div class="chips" class:dim={disabled} class:locked role="group" aria-label="Tier">
	<button class="filter-chip" aria-pressed={selected === null} {disabled} onclick={() => select(null)}>None</button>
	{#each tiers as t (t.id)}
		<button class="filter-chip tier" aria-pressed={selected === t.id} {disabled} onclick={() => select(t.id)}
			title={locked && selected === t.id ? 'Set by the picked task' : undefined}>
			<i style:background={t.color}></i>{t.name}
		</button>
	{/each}
</div>

<style>
	.chips { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; padding: 2px; margin: 0 -2px; max-width: 100%; }
	.chips::-webkit-scrollbar { display: none; }
	.dim .filter-chip { opacity: .4; }
	.locked .filter-chip:not([aria-pressed=true]) { opacity: .6; }
	.tier { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; flex: none; }
	.tier i { width: 9px; height: 9px; flex: none; box-shadow: inset 0 0 0 1px #0000001a; }
	.filter-chip:disabled { cursor: default; }
</style>
