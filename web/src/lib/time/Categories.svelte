<script lang="ts">
	import PixelIcon from '#lib/PixelIcon.svelte';
	// Settings - time categories: list plus a sheet to edit.
	// Built-in categories can change name, color and common titles, be reset, and be deleted (archived and hidden from this list)
	// and restored in bulk; custom ones also archive and delete. Task-tier categories share their name and color with the task tier
	// (editing either updates both); they archive and reset, but are only deleted by deleting the tier in Settings → Tiers.
	import { onMount } from 'svelte';
	import { ApiError, errorText } from '#lib/api.ts';
	import Sheet from '#lib/Sheet.svelte';
	import { taxonomy } from '#lib/taxonomy.svelte.ts';
	import { toast } from '#lib/toast.svelte.ts';
	import { cachedConfig, loadConfig } from './cache.ts';
	let { loadInitialConfig }: { loadInitialConfig: typeof loadConfig } = $props();
	import { time, type Category, type CategoryInput } from './client.ts';
	import { watchJournal } from './storage.ts';

	const SWATCHES = ['#4A90E2', '#F5B74F', '#E86A58', '#82AC89', '#EB9654', '#A38AC4', '#5BB5B0', '#E57FA8', '#8D99AE', '#C9A27E', '#E5E7EB', '#D93848'];

	let list = $state<Category[] | null>(null);
	let error = $state('');
	let editing = $state<{ id: string | null; base: Category | null } | null>(null);
	let form = $state<CategoryInput & { archived: boolean }>({ name: '', color: SWATCHES[0], titles: [], archived: false });
	let original = '';
	let newTitle = $state('');
	let busy = $state(false), formError = $state(''), confirming = $state<'delete' | 'reset' | null>(null);
	const dirty = $derived(!!editing && (Boolean(newTitle.trim()) || JSON.stringify(form) !== original));
	const visible = $derived((list ?? []).filter((c) => !c.system && !(c.builtin && c.archived)));
	const deleted = $derived((list ?? []).filter((c) => !c.system && c.builtin && c.archived));

	async function load(fetchConfig = loadConfig) {
		try {
			const conf = await fetchConfig();
			if (conf) list = conf.categories;
			error = '';
		} catch (e) { error = errorText(e); }
	}
	onMount(() => {
		const conf = cachedConfig();
		list = conf?.categories ?? null;
		void load(loadInitialConfig);
		// Tier edits elsewhere in Settings rename or recolor tier categories
		return watchJournal((change) => { if (change.type === 'config') void load(); });
	});

	function open(c: Category | null) {
		form = c ? { name: c.name, color: c.color, titles: [...c.titles], archived: c.archived }
			: { name: '', color: SWATCHES[(visible.length) % SWATCHES.length], titles: [], archived: false };
		original = JSON.stringify(form);
		newTitle = ''; formError = ''; confirming = null;
		editing = { id: c?.id ?? null, base: c };
	}
	const close = () => { if (!busy) editing = null; };
	const isTier = $derived(editing?.base?.tier !== undefined);

	function addTitle() {
		const t = newTitle.trim();
		if (t && !form.titles.includes(t) && form.titles.length < 20) form.titles = [...form.titles, t];
		newTitle = '';
	}

	async function run(action: () => Promise<unknown>, message: string) {
		if (busy) return;
		const isTierEdit = isTier;
		busy = true; formError = '';
		try {
			await action();
			original = JSON.stringify(form);
			editing = null;
			toast.show(message, null, 2400);
			// A tier category's name and color are the task tier's
			if (isTierEdit) void taxonomy.reload();
			await load();
		} catch (e) {
			formError = e instanceof ApiError && e.status === 409 ? e.message : errorText(e);
		} finally { busy = false; }
	}
	function save() {
		addTitle();
		const input: CategoryInput = { name: form.name.trim(), color: form.color, titles: form.titles };
		if (!editing?.base?.builtin) input.archived = form.archived;
		const id = editing?.id;
		void run(() => id ? time.saveCategory(id, input) : time.addCategory(input), id ? 'Category saved' : 'Category added');
	}
	function remove() {
		if (!editing?.id) return;
		if (confirming !== 'delete') { confirming = 'delete'; return; }
		const id = editing.id, base = editing.base;
		// Built-ins are archived rather than removed: their entries keep showing and counting, and Restore brings them back
		if (base?.builtin) void run(() => time.saveCategory(id, { name: base.name, color: base.color, titles: base.titles, archived: true }), 'Category deleted');
		else void run(() => time.removeCategory(id), 'Category deleted');
	}
	function reset() {
		if (!editing?.id) return;
		if (confirming !== 'reset') { confirming = 'reset'; return; }
		const id = editing.id;
		void run(() => time.removeCategory(id), 'Defaults restored');
	}
	async function restoreDeleted() {
		if (busy) return;
		busy = true;
		try {
			for (const c of deleted) await time.saveCategory(c.id, { name: c.name, color: c.color, titles: c.titles, archived: false });
			toast.show('Categories restored', null, 2400);
		} catch (e) { error = errorText(e); }
		finally { busy = false; await load(); }
	}
</script>

<section class="card stack" aria-label="Time categories">
	<div class="head"><h2 class="h2">Time categories</h2><button class="btn ghost sm" disabled={!list} onclick={() => open(null)}>New category</button></div>
	<p class="label">The categories available in quick capture.</p>
	{#if list}
		<div class="list">
			{#each visible as c (c.id)}
				<button class="item" class:off={c.archived} onclick={() => open(c)}>
					<i style:background={c.color}></i>
					<span><strong>{c.name}</strong><small>{[c.tier !== undefined && 'Task tier', c.titles.length && c.titles.length + ' common events', c.archived && 'archived'].filter(Boolean).join(' · ') || 'No common events'}</small></span>
					<PixelIcon name="chevron-right" size={16} />
				</button>
			{/each}
		</div>
		{#if deleted.length}<button class="restore" disabled={busy} onclick={restoreDeleted}>Restore {deleted.length} deleted built-in {deleted.length === 1 ? 'category' : 'categories'}</button>{/if}
	{:else if !error}<p class="label">Loading categories…</p>{/if}
	{#if error}<div class="notice warn" role="alert">{error} <button onclick={() => load()}>Retry</button></div>{/if}
</section>

{#if editing}
	<Sheet title={editing.id ? 'Edit category' : 'New category'} {close} {dirty} locked={busy}>
		<form class="form" onsubmit={(e) => { e.preventDefault(); save(); }}>
			<label>Name<input bind:value={form.name} maxlength={isTier ? 24 : 40} placeholder="e.g. Piano practice" required/></label>
			{#if isTier}<p class="label">Follows a task tier: its name and color are the tier's, so changing them here renames or recolors the tier too.</p>{/if}

			<div class="group" role="group" aria-label="Color">
				<span>Color</span>
				<div class="swatches">
					{#each SWATCHES as s}<button type="button" class="swatch" style:background={s} aria-label={'Color ' + s} aria-pressed={form.color.toLowerCase() === s.toLowerCase()} onclick={() => (form.color = s)}></button>{/each}
					<label class="swatch custom" title="Custom color" style:background={SWATCHES.some((s) => s.toLowerCase() === form.color.toLowerCase()) ? undefined : form.color}>
						<input type="color" aria-label="Custom color" bind:value={form.color}/>
						<PixelIcon name="plus" size={16} />
					</label>
				</div>
			</div>

			<div class="group" role="group" aria-label="Common events">
				<span>Common events<small>offered in quick capture, up to 20</small></span>
				{#if form.titles.length}
					<div class="titles">{#each form.titles as t (t)}<span class="title-chip">{t}<button type="button" aria-label={'Remove ' + t} onclick={() => (form.titles = form.titles.filter((v) => v !== t))}>×</button></span>{/each}</div>
				{/if}
				<div class="add">
					<input aria-label="Add common event" placeholder="Type and press Enter to add" bind:value={newTitle} maxlength="80"
						onkeydown={(e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addTitle(); } }}/>
					<button type="button" class="btn ghost sm" disabled={!newTitle.trim()} onclick={addTitle}>Add</button>
				</div>
			</div>

			{#if editing.id && !editing.base?.builtin}
				<label class="toggle"><input type="checkbox" bind:checked={form.archived}/><span>Archived<small>hidden from quick capture; existing entries still show and count</small></span></label>
			{/if}

			{#if formError}<div class="notice warn" role="alert">{formError}</div>{/if}
			<div class="sheet-foot">
				{#if editing.id && !isTier}
					<button type="button" class="danger" disabled={busy} onclick={remove} onblur={() => (confirming = null)}>{confirming === 'delete' ? 'Confirm delete' : 'Delete'}</button>
				{/if}
				{#if editing.base?.builtin || isTier}
					<button type="button" class="danger" disabled={busy} onclick={reset} onblur={() => (confirming = null)}>{confirming === 'reset' ? 'Confirm reset' : 'Reset'}</button>
				{/if}
				<button class="btn sm grow" disabled={busy || !form.name.trim()}>Save</button>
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
	.item i { width: 14px; height: 14px; flex: none; box-shadow: inset 0 0 0 1px #0000001a; }
	.item span { flex: 1; min-width: 0; display: grid; gap: 2px; }
	.item strong { font-weight: 500; font-size: 15px; overflow-wrap: anywhere; }
	.item small { font-size: 12px; color: var(--muted); }
	.item :global(svg) { color: var(--muted); flex: none; }
	.item.off strong { color: var(--muted); }
	@media (hover: hover) { .item:hover strong { text-decoration: underline; text-underline-offset: 3px; } }

	.form { display: grid; gap: 16px; }
	label, .group { display: grid; gap: 6px; font-size: 13px; color: var(--muted); min-width: 0; }
	.group > span { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
	.group small { font-size: 12px; }
	input:not([type=color]):not([type=checkbox]) { width: 100%; min-width: 0; min-height: 44px; --px: 1px; --frame: var(--line); border: var(--px) solid transparent; --fill: var(--soft); background: var(--pxr); padding: 0 12px; font: inherit; font-size: 16px; color: var(--ink); outline: none; }
	input:focus-visible { --frame: var(--ink); --fill: var(--card); }
	.swatches { display: flex; flex-wrap: wrap; gap: 8px; }
	.swatch { width: 34px; height: 34px; box-shadow: inset 0 0 0 1px #0000001f; position: relative; display: grid; place-items: center; cursor: pointer; }
	.swatch[aria-pressed=true] { outline: 2px solid var(--ink); outline-offset: 2px; }
	.custom { background: conic-gradient(#E86A58, #F5B74F, #82AC89, #4A90E2, #A38AC4, #E86A58); color: #fff; }
	.custom input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
	.custom:has(input:focus-visible) { outline: 2px solid var(--ink); outline-offset: 2px; }
	.titles { display: flex; flex-wrap: wrap; gap: 6px; }
	.title-chip { display: inline-flex; align-items: center; gap: 2px; max-width: 100%; overflow-wrap: anywhere; padding-left: 12px; min-height: 36px; --fill: var(--soft); background: var(--pxr); --px: 1px; --frame: var(--line); border: var(--px) solid transparent; color: var(--ink); font-size: 14px; }
	.title-chip button { flex: none; width: 32px; height: 34px; color: var(--muted); font-size: 16px; }
	.add { display: flex; gap: 8px; }
	.add input { flex: 1; }
	.toggle { display: flex; align-items: flex-start; gap: 10px; color: var(--ink); font-size: 15px; cursor: pointer; }
	.toggle input { margin: 2px 0 0; }
	.toggle span { display: grid; gap: 2px; } .toggle small { color: var(--muted); font-size: 12px; }
	.restore { justify-self: start; min-height: 36px; font-size: 13px; color: var(--muted); text-decoration: underline; text-underline-offset: 3px; }
	.danger { min-height: 44px; padding: 0 8px; color: var(--danger); font-size: 14px; flex: none; }
	.grow { flex: 1; }
</style>
