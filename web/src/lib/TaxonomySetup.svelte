<script lang="ts">
	// Settings - tiers and flags: list plus a sheet to rename, recolor, add or delete. A tier/flag still used by a task cannot be deleted.
	import { ApiError, errorText } from './api.ts';
	import Sheet from './Sheet.svelte';
	import { store } from './store.svelte.ts';
	import { taxonomy } from './taxonomy.svelte.ts';
	import { toast } from './toast.svelte.ts';

	const SWATCHES = ['#ffb3d9', '#ffcfa0', '#b6e8ae', '#b3d9ff', '#d6c2f7', '#f5b74f', '#e86a58', '#82ac89', '#a38ac4', '#5bb5b0', '#8d99ae', '#d93848'];

	type Kind = 'tier' | 'flag';
	type Editing = { kind: Kind; id: number | string | null; name: string; color: string };

	let editing = $state<Editing | null>(null);
	let formName = $state('');
	let formColor = $state(SWATCHES[0]);
	let busy = $state(false);
	let formError = $state('');
	let confirmDelete = $state(false);

	const dirty = $derived(!!editing && (formName.trim() !== editing.name || formColor.toLowerCase() !== editing.color.toLowerCase()));

	function open(kind: Kind, item?: { id: number | string; name: string; color: string }) {
		editing = { kind, id: item?.id ?? null, name: item?.name ?? '', color: item?.color ?? SWATCHES[(kind === 'tier' ? taxonomy.tiers.length : taxonomy.flags.length) % SWATCHES.length] };
		formName = editing.name;
		formColor = editing.color;
		formError = '';
		confirmDelete = false;
	}
	const close = () => { if (!busy) editing = null; };

	async function save() {
		if (!editing || busy) return;
		const name = formName.trim();
		if (!name) return;
		busy = true;
		formError = '';
		try {
			if (editing.kind === 'tier') {
				if (editing.id == null) await taxonomy.createTier(name, formColor);
				else await taxonomy.updateTier(Number(editing.id), { name, color: formColor });
			} else {
				if (editing.id == null) await taxonomy.createFlag(name, formColor);
				else await taxonomy.updateFlag(String(editing.id), { name, color: formColor });
			}
			toast.show(editing.id == null ? 'Added' : 'Saved', null, 2400);
			editing = null;
		} catch (e) {
			formError = e instanceof ApiError ? e.message : errorText(e);
		} finally {
			busy = false;
		}
	}

	async function remove() {
		if (!editing?.id || busy) return;
		if (!confirmDelete) {
			confirmDelete = true;
			return;
		}
		busy = true;
		formError = '';
		try {
			if (editing.kind === 'tier') await taxonomy.removeTier(Number(editing.id));
			else await taxonomy.removeFlag(String(editing.id));
			toast.show('Deleted', null, 2400);
			editing = null;
		} catch (e) {
			formError = e instanceof ApiError ? e.message : errorText(e);
			confirmDelete = false;
		} finally {
			busy = false;
		}
	}

	const count = (kind: Kind, id: number | string) =>
		store.live.filter((t) => (kind === 'tier' ? t.tier === id : t.flag === id)).length;
</script>

<section class="card stack" aria-label="Tiers">
	<div class="head"><h2 class="h2">Tiers</h2><button class="btn ghost sm" onclick={() => open('tier')}>New tier</button></div>
	<p class="label">Group the to-do list. Each tier has a name and a color; the color tints every task in it. Leave a task untiered and it shows at the bottom.</p>
	<div class="list">
		{#each taxonomy.tiers as t (t.id)}
			<button class="item" onclick={() => open('tier', t)}>
				<i style:background={t.color}></i>
				<span><strong>{t.name}</strong><small>{count('tier', t.id)} tasks</small></span>
				<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>
			</button>
		{:else}
			<p class="label">No tiers yet.</p>
		{/each}
	</div>
</section>

<section class="card stack" aria-label="Flags">
	<div class="head"><h2 class="h2">Flags</h2><button class="btn ghost sm" onclick={() => open('flag')}>New flag</button></div>
	<p class="label">One marker per task: its first letter shows in the task row, in this color.</p>
	<div class="list">
		{#each taxonomy.flags as f (f.id)}
			<button class="item" onclick={() => open('flag', f)}>
				<i style:background={f.color}></i>
				<span><strong>{f.name}</strong><small>{count('flag', f.id)} tasks</small></span>
				<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>
			</button>
		{:else}
			<p class="label">No flags yet.</p>
		{/each}
	</div>
	{#if taxonomy.error}<div class="notice warn" role="alert">{taxonomy.error}</div>{/if}
</section>

{#if editing}
	<Sheet title={editing.id == null ? (editing.kind === 'tier' ? 'New tier' : 'New flag') : editing.kind === 'tier' ? 'Edit tier' : 'Edit flag'} {close} {dirty} locked={busy}>
		<form class="form" onsubmit={(e) => { e.preventDefault(); save(); }}>
			<label>Name<input bind:value={formName} maxlength="24" placeholder={editing.kind === 'tier' ? 'e.g. This week' : 'e.g. Blocked'} required/></label>

			<div class="group" role="group" aria-label="Color">
				<span>Color</span>
				<div class="swatches">
					{#each SWATCHES as s}<button type="button" class="swatch" style:background={s} aria-label={'Color ' + s} aria-pressed={formColor.toLowerCase() === s.toLowerCase()} onclick={() => (formColor = s)}></button>{/each}
					<label class="swatch custom" title="Custom color" style:background={SWATCHES.some((s) => s.toLowerCase() === formColor.toLowerCase()) ? undefined : formColor}>
						<input type="color" aria-label="Custom color" bind:value={formColor}/>
						<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
					</label>
				</div>
			</div>

			{#if formError}<div class="notice warn" role="alert">{formError}</div>{/if}
			<div class="sheet-foot">
				{#if editing.id != null}
					<button type="button" class="danger" disabled={busy} onclick={remove} onblur={() => (confirmDelete = false)}>
						{confirmDelete ? 'Confirm delete' : 'Delete'}
					</button>
				{/if}
				<button class="btn sm grow" disabled={busy || !formName.trim()}>Save</button>
			</div>
		</form>
	</Sheet>
{/if}

<style>
	.head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
	.head h2 { margin: 0; }
	p { margin: 0; }
	.list { display: grid; }
	.item { display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 6px 0; text-align: left; border-top: 1px solid var(--line); }
	.item i { width: 14px; height: 14px; border-radius: 50%; flex: none; box-shadow: inset 0 0 0 1px #0000001a; }
	.item span { flex: 1; min-width: 0; display: grid; gap: 2px; }
	.item strong { font-weight: 500; font-size: 15px; overflow-wrap: anywhere; }
	.item small { font-size: 12px; color: var(--muted); }
	.item svg { color: var(--muted); flex: none; }
	@media (hover: hover) { .item:hover strong { text-decoration: underline; text-underline-offset: 3px; } }

	.form { display: grid; gap: 16px; }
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
