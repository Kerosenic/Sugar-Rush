<script lang="ts">
	// Horizontal tag picker for the timer, styled like the tier chips: every active journal tag as a toggle chip
	// (multi-select), then a "+" chip that opens an inline field to add a new tag.
	import PixelIcon from '#lib/PixelIcon.svelte';
	import { errorText } from '#lib/api.ts';
	import { compareTagNames, time, type Tag, type TagUsage } from '#lib/time/client.ts';
	let { tags, usage, selected, change, created, offline = false }: {
		tags: Tag[]; usage?: TagUsage; selected: string[]; change: (ids: string[]) => void;
		created: (t: Tag) => void; offline?: boolean;
	} = $props();

	let adding = $state(false), name = $state(''), busy = $state(false), error = $state('');
	let input = $state<HTMLInputElement>();
	const list = $derived([...tags].filter((t) => !t.archived)
		.sort((a, b) => (usage?.[b.id] ?? 0) - (usage?.[a.id] ?? 0) || compareTagNames(a, b)));

	function toggle(id: string) { change(selected.includes(id) ? selected.filter((v) => v !== id) : [...selected, id]); }
	function open() { adding = true; error = ''; queueMicrotask(() => input?.focus()); }
	function cancel() { adding = false; name = error = ''; }
	async function add() {
		const q = name.trim();
		if (!q || busy) return;
		const existing = list.find((t) => t.name.toLowerCase() === q.toLowerCase());
		if (existing) { if (!selected.includes(existing.id)) toggle(existing.id); cancel(); return; }
		if (offline) { error = 'Offline: new tags need a connection'; return; }
		busy = true; error = '';
		try {
			const tag = await time.tag(q);
			created(tag); if (!selected.includes(tag.id)) toggle(tag.id); cancel();
		} catch (e) { error = errorText(e); } finally { busy = false; }
	}
</script>

<div class="chips" role="group" aria-label="Tags">
	{#each list as t (t.id)}
		<button type="button" class="filter-chip" aria-pressed={selected.includes(t.id)} onclick={() => toggle(t.id)}>{t.name}</button>
	{/each}
	{#if adding}
		<form class="new" onsubmit={(e) => { e.preventDefault(); void add(); }}>
			<input bind:this={input} bind:value={name} aria-label="New tag" placeholder="New tag" maxlength="80"
				onkeydown={(e) => { if (e.key === 'Escape') cancel(); }} onblur={() => { if (!name.trim()) cancel(); }}/>
			<button class="filter-chip" aria-label="Add tag" title="Add tag" disabled={!name.trim() || busy}><PixelIcon name="check" size={14} /></button>
		</form>
	{:else}
		<button type="button" class="filter-chip plus" aria-label="New tag" title="New tag" onclick={open}><PixelIcon name="plus" size={14} /></button>
	{/if}
</div>
{#if error}<small class="err" role="alert">{error}</small>{/if}

<style>
	.chips { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; padding: 2px; margin: 0 -2px; max-width: 100%; }
	.chips::-webkit-scrollbar { display: none; }
	.filter-chip { white-space: nowrap; flex: none; }
	.plus, .new .filter-chip { display: inline-grid; place-items: center; }
	.new .filter-chip:disabled { opacity: .4; cursor: default; }
	.new { display: flex; gap: 6px; flex: none; }
	.new input { width: 9em; min-height: 32px; padding: 0 8px; font: inherit; font-size: 14px; --px: 1px; --frame: var(--ink); border: var(--px) solid transparent; --fill: var(--card); background: var(--pxr); color: var(--ink); }
	.err { font-size: 12px; color: var(--muted); }
</style>
