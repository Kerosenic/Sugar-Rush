<script lang="ts">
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
					<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>
				</button>
			{/if}
		</span>
	{/each}
	<button class="filter-chip plus" aria-label="New tier" title="New tier" onclick={add}>
		<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
	</button>
</div>

<style>
	.chips { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; padding: 2px; margin: 0 -2px; max-width: 100%; }
	.chips::-webkit-scrollbar { display: none; }
	.dim .filter-chip:not(.plus) { opacity: .4; }
	.chip-wrap { display: inline-flex; align-items: center; flex: none; }
	.tier { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
	.tier i { width: 9px; height: 9px; border-radius: 50%; flex: none; box-shadow: inset 0 0 0 1px #0000001a; }
	.filter-chip:disabled { cursor: default; }
	.edit { width: 28px; height: 32px; display: grid; place-items: center; color: var(--muted); flex: none; }
	.plus { display: grid; place-items: center; width: 32px; padding: 0; }
</style>
