<script lang="ts">
	// Settings - time buckets: each entry may pick one in its Review; stats total time per bucket.
	// Add, rename, recolor (the color charts draw it in) and delete; deleting one leaves the entries that used it with no bucket.
	import { onMount, tick } from 'svelte';
	import PixelIcon from '#lib/PixelIcon.svelte';
	import { errorText } from '#lib/api.ts';
	import Sheet from '#lib/Sheet.svelte';
	import { cachedConfig, loadConfig } from './cache.ts';
	import { BUCKET_COLORS, time, type Bucket } from './client.ts';

	let { loadInitialConfig }: { loadInitialConfig: typeof loadConfig } = $props();
	const MAX = 20;
	let buckets = $state.raw<Bucket[] | null>(null);
	let loadError = $state(''), message = $state('');
	let editor = $state<{ bucket: Bucket | null } | null>(null);
	let name = $state(''), color = $state(BUCKET_COLORS[0]), error = $state(''), busy = $state(false), confirming = $state(false);
	let input = $state<HTMLInputElement>();
	const original = $derived(editor?.bucket?.color ?? '');
	const dirty = $derived(name !== (editor?.bucket?.name ?? '') || (!!editor?.bucket && color.toLowerCase() !== original.toLowerCase()));
	const sameColor = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
	/** First palette color no bucket uses yet (what the server would pick too) */
	const freeColor = () => BUCKET_COLORS.find((c) => !buckets?.some((b) => sameColor(b.color, c))) ?? BUCKET_COLORS[(buckets?.length ?? 0) % BUCKET_COLORS.length];

	async function load(fetchConfig = loadConfig) {
		try {
			const config = await fetchConfig();
			if (!config) return;
			buckets = config.buckets;
			loadError = '';
		} catch (e) { loadError = errorText(e); }
	}
	onMount(() => {
		const config = cachedConfig();
		if (config?.buckets) buckets = config.buckets;
		void load(loadInitialConfig);
	});

	async function edit(bucket: Bucket | null) {
		name = bucket?.name ?? '';
		color = bucket?.color ?? freeColor();
		message = error = '';
		confirming = false;
		editor = { bucket };
		await tick();
		input?.focus();
	}
	async function run(action: () => Promise<unknown>, done: string) {
		if (busy) return;
		busy = true; error = '';
		try {
			await action();
			message = done;
			editor = null;
			await load();
		} catch (e) { error = errorText(e); }
		finally { busy = false; confirming = false; }
	}
	function save() {
		const next = name.trim(), bucket = editor?.bucket;
		if (!editor || !next) return;
		void run(() => bucket ? time.saveBucket(bucket.id, next, color) : time.addBucket(next, color), bucket ? 'Bucket saved' : 'Bucket added');
	}
	function remove() {
		const bucket = editor?.bucket;
		if (!bucket) return;
		if (!confirming) { confirming = true; return; }
		void run(() => time.removeBucket(bucket.id), 'Bucket deleted');
	}
</script>

<section class="card stack" aria-labelledby="bucket-heading">
	<div class="head">
		<h2 class="h2" id="bucket-heading">Time buckets</h2>
		{#if buckets}<button class="btn ghost sm" disabled={buckets.length >= MAX} onclick={() => edit(null)}><span aria-hidden="true">+</span> New bucket</button>{/if}
	</div>
	<p class="label help">Each entry can count toward one bucket, picked when reviewing it; insights split your time by bucket.</p>
	{#if buckets}
		{#if buckets.length}
			<div class="list">
				{#each buckets as b (b.id)}
					<button class="item" aria-haspopup="dialog" onclick={() => edit(b)}><span class="dot" style:background={b.color} aria-hidden="true"></span><strong>{b.name}</strong><PixelIcon name="chevron-right" size={16} /></button>
				{/each}
			</div>
		{:else}<p class="label help">No time buckets yet.</p>{/if}
	{:else if !loadError}<p class="label help" role="status">Loading time buckets…</p>{/if}
	{#if loadError}<div class="notice warn" role="alert">{loadError} <button onclick={() => load()}>Retry</button></div>{/if}
	{#if message}<div class="notice ok" role="status">{message}</div>{/if}
</section>

{#if editor}
	<Sheet title={editor.bucket ? 'Edit time bucket' : 'New time bucket'} locked={busy} {dirty} close={() => editor = null}>
		<form class="stack" onsubmit={(e) => { e.preventDefault(); save(); }}>
			<label class="field"><span class="label">Name</span><input bind:this={input} bind:value={name} maxlength="40" required disabled={busy} placeholder="e.g. Deep work"/></label>
			<div class="field" role="group" aria-label="Color">
				<span class="label">Color</span>
				<div class="swatches">
					{#each BUCKET_COLORS as s}<button type="button" class="swatch" style:background={s} aria-label={'Color ' + s} aria-pressed={sameColor(color, s)} disabled={busy} onclick={() => (color = s)}></button>{/each}
					<label class="swatch custom" title="Custom color" style:background={BUCKET_COLORS.some((s) => sameColor(s, color)) ? undefined : color}>
						<input type="color" aria-label="Custom color" bind:value={color} disabled={busy}/>
						<PixelIcon name="plus" size={16} />
					</label>
				</div>
			</div>
			{#if editor.bucket}<p class="label help">Deleting it leaves the entries that use it with no bucket.</p>{/if}
			{#if error}<div class="notice warn" role="alert">{error}</div>{/if}
			<div class="sheet-foot">
				{#if editor.bucket}<button class="btn ghost sm danger" type="button" disabled={busy} onclick={remove} onblur={() => confirming = false}>{confirming ? 'Confirm delete' : 'Delete'}</button>{/if}
				<button class="btn sm grow" disabled={busy || !name.trim() || !dirty}>Save bucket</button>
			</div>
		</form>
	</Sheet>
{/if}

<style>
	.head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
	.head h2, .help { margin: 0; }
	.list { display: grid; }
	.item { display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 6px 0; text-align: left; border-top: 1px solid var(--line); }
	.item strong { flex: 1; font-weight: 500; font-size: 15px; overflow-wrap: anywhere; min-width: 0; }
	.item :global(svg) { color: var(--muted); flex: none; }
	.dot { width: 12px; height: 12px; flex: none; clip-path: var(--notch1); box-shadow: inset 0 0 0 1px #0000001f; }
	.swatches { display: flex; flex-wrap: wrap; gap: 8px; }
	.swatch { width: 34px; height: 34px; box-shadow: inset 0 0 0 1px #0000001f; position: relative; display: grid; place-items: center; cursor: pointer; }
	.swatch[aria-pressed=true] { outline: 2px solid var(--ink); outline-offset: 2px; }
	.custom { background: conic-gradient(#E86A58, #F5B74F, #82AC89, #4A90E2, #A38AC4, #E86A58); color: #fff; }
	.custom input { position: absolute; inset: 0; width: 100%; height: 100%; min-height: 0; padding: 0; opacity: 0; cursor: pointer; }
	.custom:has(input:focus-visible) { outline: 2px solid var(--ink); outline-offset: 2px; }
	@media (hover: hover) { .item:hover strong { text-decoration: underline; text-underline-offset: 3px; } }
	.field { display: grid; gap: 6px; }
	input { width: 100%; min-width: 0; min-height: 44px; padding: 8px 12px; font: inherit; font-size: 16px; color: var(--ink); --fill: var(--soft); background: var(--pxr); --px: 1px; --frame: var(--line); border: var(--px) solid transparent; }
	input:focus-visible { --frame: var(--ink); --fill: var(--card); outline: 1px solid var(--ink); }
	.danger { color: var(--danger); }
	.grow { flex: 1; }
	.btn:disabled { opacity: .45; }
</style>
