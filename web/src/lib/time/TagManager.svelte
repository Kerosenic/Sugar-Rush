<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { errorText } from '#lib/api.ts';
	import Sheet from '#lib/Sheet.svelte';
	import { cachedConfig, loadConfig } from './cache.ts';
	import { compareTagNames, matchesTag, time, type Tag, type TagUsage } from './client.ts';

	let { loadInitialConfig }: { loadInitialConfig: typeof loadConfig } = $props();
	const pageSize = 36;
	let tags = $state.raw<Tag[] | null>(null), usage = $state.raw<TagUsage>({});
	let query = $state(''), sort = $state('usage');
	let archived = $state(false), limit = $state(pageSize);
	let loadError = $state(''), message = $state('');
	let editor = $state<{ tag: Tag | null } | null>(null);
	let name = $state(''), description = $state(''), error = $state(''), busy = $state(false);
	let input = $state<HTMLInputElement>();

	const matches = $derived((tags ?? []).filter(tag => Boolean(tag.archived) === archived && matchesTag(tag, query.trim().toLowerCase()))
		.sort((a, b) => (sort === 'usage' ? count(b) - count(a) : 0) || compareTagNames(a, b)));
	const dirty = $derived(name !== (editor?.tag?.name ?? '') || description !== (editor?.tag?.description ?? ''));
	const count = (tag: Tag) => usage[tag.id] ?? 0;
	const uses = (n: number) => (n === 1 ? '1 use' : n + ' uses');

	async function load(fetchConfig = loadConfig) {
		try {
			const config = await fetchConfig();
			if (!config) return;
			tags = config.tags;
			usage = config.tag_usage ?? {};
			loadError = '';
		} catch (e) { loadError = errorText(e); }
	}
	onMount(() => {
		const config = cachedConfig();
		if (config) { tags = config.tags; usage = config.tag_usage ?? {}; }
		void load(loadInitialConfig);
	});

	async function edit(tag: Tag | null) {
		name = tag?.name ?? '';
		description = tag?.description ?? '';
		message = error = '';
		editor = { tag };
		await tick();
		input?.focus();
	}
	async function save(archive?: boolean) {
		if (!editor || busy || !name.trim()) return;
		const { tag } = editor;
		const nextName = name.trim(), nextDescription = description.trim();
		busy = true;
		error = '';
		try {
			if (tag) {
				const archived = archive ?? Boolean(tag.archived);
				await time.editTag(tag, nextName, nextDescription, archived);
				tags = (tags ?? []).map(item => item.id === tag.id ? { ...item, name: nextName, description: nextDescription, archived } : item);
				message = archive === undefined ? 'Tag updated' : archive ? 'Tag archived' : 'Tag restored';
			} else {
				const created = await time.createTag(nextName, nextDescription);
				tags = [...(tags ?? []), created];
				query = '';
				archived = false;
				message = 'Tag added';
			}
			editor = null;
			void load();
		} catch (e) { error = errorText(e); }
		finally { busy = false; }
	}
</script>

<section class="card stack" aria-labelledby="tag-heading">
	<header>
		<h2 class="h2" id="tag-heading">Tags</h2>
		{#if tags}<button class="btn ghost sm" onclick={() => edit(null)}><span aria-hidden="true">+</span> New tag</button>{/if}
	</header>
	<p class="label help">Tags label log entries so you can filter logs by them.</p>
	{#if tags}
		<div class="filters">
			<input type="search" aria-label="Search tags" placeholder="Search tags" bind:value={query} oninput={() => limit = pageSize}/>
			<select aria-label="Sort tags" bind:value={sort} onchange={() => limit = pageSize}>
				<option value="usage">By usage</option><option value="name">By name</option>
			</select>
		</div>
		<div class="status-line">
			<span class="label">{matches.length === 1 ? '1 tag' : matches.length + ' tags'}</span>
			<button class="filter" aria-pressed={archived} onclick={() => { archived = !archived; limit = pageSize; }}>Archived</button>
		</div>
		{#if matches.length}
			<div class="tags">
				{#each matches.slice(0, limit) as tag (tag.id)}
					<button class="tag" aria-haspopup="dialog" onclick={() => edit(tag)}><span>{tag.name}</span><small aria-label={uses(count(tag))}>{count(tag)}</small></button>
				{/each}
			</div>
			{#if matches.length > limit}<button class="btn ghost sm" onclick={() => limit += pageSize}>Show more</button>{/if}
		{:else}<p class="label empty">{query.trim() ? 'No matches' : `No ${archived ? 'archived ' : ''}tags yet`}</p>{/if}
	{:else if !loadError}<p class="label empty" role="status">Loading tags…</p>{/if}
	{#if loadError}<div class="notice warn" role="alert">{loadError} <button onclick={() => load()}>Retry</button></div>{/if}
	{#if message}<div class="notice ok" role="status">{message}</div>{/if}
</section>

{#if editor}
	<Sheet title={editor.tag ? 'Edit tag' : 'New tag'} locked={busy} {dirty} close={() => editor = null}>
		<form class="stack editor" onsubmit={event => { event.preventDefault(); void save(); }}>
			<label class="field"><span class="label">Name</span><input bind:this={input} bind:value={name} maxlength="80" required disabled={busy}/></label>
			<label class="field"><span class="label">Description</span><textarea bind:value={description} maxlength="500" rows="3" disabled={busy}></textarea></label>
			{#if editor.tag}<p class="label empty">{uses(count(editor.tag))}{editor.tag.archived ? ' · archived' : ''}</p>{/if}
			{#if error}<div class="notice warn" role="alert">{error}</div>{/if}
			<div class="sheet-foot">
				{#if editor.tag}<button class="btn ghost sm" type="button" disabled={busy || dirty} onclick={() => save(!editor?.tag?.archived)}>{editor.tag.archived ? 'Restore' : 'Archive'}</button>{/if}
				<button class="btn sm grow" disabled={busy || !name.trim()}>Save tag</button>
			</div>
		</form>
	</Sheet>
{/if}

<style>
	header, .status-line { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
	h2, .empty, .help { margin: 0; }
	.filters { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
	input, select, textarea { width: 100%; min-width: 0; min-height: 44px; padding: 8px 12px; font: inherit; font-size: 16px; color: var(--ink); --fill: var(--soft); background: var(--pxr); --px: 1px; --frame: var(--line); border: var(--px) solid transparent; }
	textarea { resize: vertical; }
	.tags { display: flex; gap: 8px; flex-wrap: wrap; }
	.tag, .filter { --px: 1px; --frame: var(--line); border: var(--px) solid transparent; font-size: 14px; --fill: transparent; background: var(--pxr); }
	.tag { display: flex; align-items: center; gap: 8px; max-width: 100%; min-height: 44px; padding: 5px 13px; --fill: var(--soft); text-align: start; }
	.tag span { overflow-wrap: anywhere; }
	.tag small { color: var(--muted); font-variant-numeric: tabular-nums; }
	.filter { min-height: 36px; padding: 4px 10px; color: var(--muted); }
	.filter[aria-pressed=true] { --fill: var(--ink); --frame: var(--ink); color: var(--on-ink); }
	.grow { flex: 1; }
	.btn:disabled { opacity: .45; }
	@media (hover: hover) { .tag:hover { --frame: var(--ink); } }
</style>
