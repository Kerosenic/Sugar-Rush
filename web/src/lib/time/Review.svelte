<script lang="ts">
	import { untrack } from 'svelte';
	import { errorText } from '#lib/api.ts';
	import { clock, minute, duration, time, type Entry, type Config, type Tag } from './client.ts';
	import TagSelect from './TagSelect.svelte';
	import TaskLink from './TaskLink.svelte';
	let { entry, config, done, created, offline = false, busy = $bindable(false), dirty = $bindable(false) }: {
		entry: Entry; config: Config; done: () => void; created: (tag: Tag) => void; offline?: boolean; busy?: boolean; dirty?: boolean;
	} = $props();
	const original = untrack(() => structuredClone($state.snapshot(entry)));
	let draft = $state<Entry>(structuredClone(original));
	let start = $state(clock(original.start_min));
	let cut = $state(untrack(() => clock(entry.start_min + Math.max(1, Math.min(entry.duration_min - 1, config.settings.unit_min)))));
	let error = $state(''), remove = $state(false);
	let addingTag = $state(false);
	const blocked = $derived(offline || busy || addingTag);
	const validTime = $derived(Number.isInteger(draft.duration_min) && draft.duration_min > 0 && minute(start) + draft.duration_min <= 1440);
	const cat = $derived(config.categories.find((c) => c.id === draft.category_id)!);
	const end = $derived(entry.start_min + entry.duration_min);
	const endMin = $derived(minute(start) + draft.duration_min);
	const scales = [{ key: 'happiness', label: 'Happiness' }, { key: 'meaning', label: 'Meaning' }] as const;
	$effect(() => { dirty = start !== clock(original.start_min) || JSON.stringify($state.snapshot(draft)) !== JSON.stringify(original); });

	async function run(action: () => Promise<unknown>) {
		if (blocked) return; busy = true; error = '';
		try { await action(); dirty = false; done(); } catch (e) { error = errorText(e); } finally { busy = false; }
	}
	function save() {
		const { title, task_id, duration_min, category_id, bucket, happiness, meaning, tags, note } = draft;
		return run(() => time.patch(entry, { title, task_id, start_min: minute(start), duration_min, category_id, bucket, happiness, meaning, tags, note, reviewed_at: new Date().toISOString() }));
	}
</script>
<div class="review">
	{#if offline}<div class="notice" role="status">Offline; keep filling it in, it saves once you are back online.</div>{/if}
	<label>Event name<input bind:value={draft.title} maxlength="500"/></label>
	<TaskLink value={draft.task_id} category={cat} change={task => draft.task_id = task?.id ?? null} showDetails/>
	<div class="pair"><label>Start time<input type="time" bind:value={start}/></label><label>Duration (minutes)<input type="number" inputmode="numeric" min="1" max="1440" bind:value={draft.duration_min}/></label></div>
	{#if validTime}<small class="span" aria-live="polite">{clock(minute(start))} – {clock(endMin)} · {duration(draft.duration_min)} total</small>{/if}
	<label>Category<select bind:value={draft.category_id}>{#each config.categories.filter((c) => !c.system && (!c.archived || c.id === original.category_id)) as c}<option value={c.id}>{c.name}</option>{/each}</select></label>

	<div class="group" role="group" aria-label="Time bucket">
		<span class="legend">Time bucket</span>
		<div class="chips">
			<button aria-pressed={draft.bucket === null} onclick={() => draft.bucket = null}>None</button>
			{#each config.buckets as b (b.id)}<button aria-pressed={draft.bucket === b.id} onclick={() => draft.bucket = b.id}>{b.name}</button>{/each}
		</div>
	</div>
	{#each scales as s (s.key)}
		<div class="group" role="group" aria-label={s.label}>
			<span class="legend">{s.label}<small>{draft[s.key] === null ? 'Not rated' : draft[s.key] + ' / 10'}</small></span>
			<div class="scores">{#each Array.from({ length: 10 }, (_, i) => i + 1) as n}<button aria-pressed={draft[s.key] === n} onclick={() => draft[s.key] = draft[s.key] === n ? null : n}>{n}</button>{/each}</div>
		</div>
	{/each}
	<TagSelect tags={config.tags} usage={config.tag_usage} selected={draft.tags} change={(ids) => draft.tags = ids} {created} {offline} bind:busy={addingTag}/>
	<label>Note<textarea bind:value={draft.note} maxlength="5000" rows="2" placeholder="Note (optional)"></textarea></label>

	<div class="more">
		<details><summary>Split or delete the original entry</summary>
			<p>{clock(entry.start_min)} – {clock(end)} · {entry.title}</p>
			<div class="pair"><label>Split point<input type="time" bind:value={cut}/></label><button class="btn ghost sm" disabled={blocked || !(minute(cut) > entry.start_min && minute(cut) < end)} onclick={() => run(() => time.split(entry, minute(cut)))}>Split into two</button></div>
			<button class="danger" disabled={blocked} onclick={() => remove ? run(() => time.remove(entry)) : remove = true} onblur={() => remove = false}>{remove ? 'Confirm deleting this entry' : 'Delete time block'}</button>
		</details>
	</div>
	{#if error}<div role="alert" class="notice warn">{error}</div>{/if}
	<div class="sheet-foot"><button class="btn sm block" disabled={blocked || !draft.title.trim() || !validTime} onclick={save}>Save review</button></div>
</div>
<style>
	.review { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
	label, .group { display: grid; gap: 6px; font-size: 13px; color: var(--muted); min-width: 0; }
	.legend { display: flex; justify-content: space-between; align-items: baseline; }
	.legend small { font-size: 12px; font-variant-numeric: tabular-nums; }
	input, select, textarea { min-width: 0; width: 100%; --px: 1px; --frame: var(--line); border: var(--px) solid transparent; padding: 8px 10px; min-height: 44px; --fill: var(--soft); background: var(--pxr); color: var(--ink); font: inherit; font-size: 16px; }
	textarea { resize: vertical; field-sizing: content; min-height: 66px; }
	input:focus-visible, select:focus-visible, textarea:focus-visible { --frame: var(--ink); --fill: var(--card); outline: 1px solid var(--ink); }
	.span { margin-top: -8px; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
	.pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; align-items: end; }
	.scores { display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 4px; }
	.scores button { height: 40px; --fill: var(--soft); background: var(--pxr); --px: 1px; --frame: var(--line); border: var(--px) solid transparent; color: var(--ink); font-variant-numeric: tabular-nums; transition: background-color var(--dur-fast), color var(--dur-fast); }
	.chips { display: flex; flex-wrap: wrap; gap: 6px; }
	.chips button { min-height: 40px; padding: 6px 12px; --fill: var(--soft); background: var(--pxr); --px: 1px; --frame: var(--line); border: var(--px) solid transparent; color: var(--ink); font-size: 14px; transition: background-color var(--dur-fast), color var(--dur-fast); }
	.chips [aria-pressed=true], .scores [aria-pressed=true] { --fill: var(--ink); color: var(--on-ink); --frame: var(--ink); }
	.more { border-top: 1px solid var(--line); }
	details { border-bottom: 1px solid var(--line); }
	details[open] { padding-bottom: 12px; }
	summary { cursor: pointer; padding: 12px 0; font-size: 14px; color: var(--ink); min-height: 44px; box-sizing: border-box; }
	.danger { color: var(--danger); min-height: 44px; }
	p { font-size: 13px; color: var(--muted); margin: 0 0 8px; overflow-wrap: anywhere; }
	@media (max-width: 380px) { .scores { grid-template-columns: repeat(5, 1fr); } }
</style>
