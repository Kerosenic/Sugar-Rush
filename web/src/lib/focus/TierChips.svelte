<script lang="ts">
	import PixelIcon from '#lib/PixelIcon.svelte';
	// Horizontal tier picker: None + tiers + "+". The selected tier gets a small edit button.
	import type { FocusTier } from './client.ts';
	let { tiers, selected, disabled = false, select, edit, add }: {
		tiers: FocusTier[]; selected: string | null; disabled?: boolean;
		select: (id: string | null) => void; edit: (t: FocusTier) => void; add: () => void;
	} = $props();
</script>

<div class="chips" class:dim={disabled} role="group" aria-label="Tier">
	<button class="filter-chip" aria-pressed={selected === null} {disabled} onclick={() => select(null)}>None</button>
	{#each tiers as t (t.id)}
		<span class="chip-wrap">
			<button class="filter-chip tier" aria-pressed={selected === t.id} {disabled} onclick={() => select(t.id)}>
				<i style:background={t.color}></i>{t.name}
			</button>
			{#if selected === t.id && !disabled}
				<button class="edit" aria-label={'Edit ' + t.name} title="Edit tier" onclick={() => edit(t)}>
					<PixelIcon name="pencil" size={14} />
				</button>
			{/if}
		</span>
	{/each}
	<button class="filter-chip plus" aria-label="New tier" title="New tier" onclick={add}>
		<PixelIcon name="plus" size={14} />
	</button>
</div>

<style>
	.chips { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; padding: 2px; margin: 0 -2px; max-width: 100%; }
	.chips::-webkit-scrollbar { display: none; }
	.dim .filter-chip:not(.plus) { opacity: .4; }
	.chip-wrap { display: inline-flex; align-items: center; flex: none; }
	.tier { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
	.tier i { width: 9px; height: 9px; flex: none; box-shadow: inset 0 0 0 1px #0000001a; }
	.filter-chip:disabled { cursor: default; }
	.edit { width: 28px; height: 32px; display: grid; place-items: center; color: var(--muted); flex: none; }
	.plus { display: grid; place-items: center; width: 32px; padding: 0; }
</style>
