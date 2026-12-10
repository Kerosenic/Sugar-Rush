<script lang="ts">
	// Create / edit / delete a focus tier (delete is a soft delete on the server; tracked time is kept)
	import { errorText } from '#lib/api.ts';
	import { SWATCHES } from '#lib/colors.ts';
	import Sheet from '#lib/Sheet.svelte';
	import type { FocusTier } from './client.ts';
	import { focusStore } from './timer.svelte.ts';

	let { tier, close }: { tier: FocusTier | null; close: () => void } = $props();

	// The sheet is mounted per edit, so the initial prop values are all we need
	// svelte-ignore state_referenced_locally
	const initial = { name: tier?.name ?? '', color: tier?.color ?? SWATCHES[focusStore.tiers.length % SWATCHES.length] };
	let name = $state(initial.name);
	let color = $state(initial.color);
	let busy = $state(false);
	let error = $state('');
	let confirmDelete = $state(false);
	let sheet: Sheet | undefined = $state();

	const dirty = $derived(name.trim() !== initial.name || color.toLowerCase() !== initial.color.toLowerCase());

	async function save() {
		const n = name.trim();
		if (!n || busy) return;
		busy = true;
		error = '';
		try {
			if (tier) await focusStore.updateTier(tier.id, n, color);
			else await focusStore.createTier(n, color);
			sheet?.dismiss(true);
		} catch (e) {
			error = errorText(e);
		} finally { busy = false; }
	}

	async function remove() {
		if (!tier || busy) return;
		if (!confirmDelete) { confirmDelete = true; return; }
		busy = true;
		error = '';
		try {
			await focusStore.removeTier(tier.id);
			sheet?.dismiss(true);
		} catch (e) {
			error = errorText(e);
			confirmDelete = false;
		} finally { busy = false; }
	}
</script>

<Sheet bind:this={sheet} title={tier ? 'Edit tier' : 'New tier'} {close} {dirty} locked={busy}>
	<form class="form" onsubmit={(e) => { e.preventDefault(); save(); }}>
		<label>Name<input bind:value={name} maxlength="24" placeholder="e.g. Deep work" required/></label>
		<div class="group" role="group" aria-label="Color">
			<span>Color</span>
			<div class="swatches">
				{#each SWATCHES as s (s)}<button type="button" class="swatch" style:background={s} aria-label={'Color ' + s} aria-pressed={color.toLowerCase() === s.toLowerCase()} onclick={() => (color = s)}></button>{/each}
				<label class="swatch custom" title="Custom color" style:background={SWATCHES.some((s) => s.toLowerCase() === color.toLowerCase()) ? undefined : color}>
					<input type="color" aria-label="Custom color" bind:value={color}/>
					<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
				</label>
			</div>
		</div>
		{#if tier}<p class="label">Deleting hides the tier; time already tracked stays in the stats.</p>{/if}
		{#if error}<div class="notice warn" role="alert">{error}</div>{/if}
		<div class="sheet-foot">
			{#if tier}
				<button type="button" class="danger" disabled={busy} onclick={remove} onblur={() => (confirmDelete = false)}>
					{confirmDelete ? 'Confirm delete' : 'Delete'}
				</button>
			{/if}
			<button class="btn sm grow" disabled={busy || !name.trim()}>Save</button>
		</div>
	</form>
</Sheet>

<style>
	.form { display: grid; gap: 16px; }
	p { margin: 0; font-size: 13px; }
	label, .group { display: grid; gap: 6px; font-size: 13px; color: var(--muted); min-width: 0; }
	input:not([type=color]) { width: 100%; min-width: 0; min-height: 44px; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--soft); padding: 0 12px; font: inherit; font-size: 16px; color: var(--ink); outline: none; }
	input:focus-visible { border-color: var(--ink); background: var(--card); }
	.swatches { display: flex; flex-wrap: wrap; gap: 8px; }
	.swatch { width: 34px; height: 34px; border-radius: 50%; box-shadow: inset 0 0 0 1px #0000001f; position: relative; display: grid; place-items: center; cursor: pointer; }
	.swatch[aria-pressed=true] { outline: 2px solid var(--ink); outline-offset: 2px; }
	.custom { background: conic-gradient(#E86A58, #F5B74F, #82AC89, #4A90E2, #A38AC4, #E86A58); color: #fff; }
	.custom input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
	.custom:has(input:focus-visible) { outline: 2px solid var(--ink); outline-offset: 2px; }
	.danger { min-height: 44px; padding: 0 8px; color: var(--danger); font-size: 14px; flex: none; }
	.grow { flex: 1; }
</style>
