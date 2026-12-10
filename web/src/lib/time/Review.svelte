<script lang="ts">
	import { untrack } from 'svelte';
	import { errorText } from '#lib/api.ts';
	import { clock, minute, duration, entryColor, time, BUCKETS, type Entry, type Config, type Tag } from './client.ts';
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
	const w = $derived(draft.custom_weights ?? cat.weights);
	const end = $derived(entry.start_min + entry.duration_min);
	const elements = [['flow', 'Absorbed'], ['connection', 'Connection'], ['meaning', 'Meaning'], ['dopamine', 'Dopamine']];
	const endMin = $derived(minute(start) + draft.duration_min);
	const meanings = [['negative', 'Costly'], ['neutral', 'Neutral'], ['high', 'Meaningful']] as const;
	$effect(() => { dirty = start !== clock(original.start_min) || JSON.stringify($state.snapshot(draft)) !== JSON.stringify(original); });

	async function run(action: () => Promise<unknown>) {
		if (blocked) return; busy = true; error = '';
		try { await action(); dirty = false; done(); } catch (e) { error = errorText(e); } finally { busy = false; }
	}
	function save() {
		const { title, task_id, duration_min, category_id, bucket, custom_weights, happiness, meaning, elements, tags, note } = draft;
		return run(() => time.patch(entry, { title, task_id, start_min: minute(start), duration_min, category_id, bucket, custom_weights, happiness, meaning, elements, tags, note, reviewed_at: new Date().toISOString() }));
	}
	function mix(e: PointerEvent) {
		const svg = e.currentTarget as SVGSVGElement;
		const rect = svg.getBoundingClientRect();
		const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
		const x = Math.min(.5 + y / 2, Math.max(.5 - y / 2, (e.clientX - rect.left) / rect.width));
		const c = Math.max(0, x - (1 - y) / 2);
		draft.custom_weights = [1 - y, Math.max(0, y - c), c];
	}
	function setWeight(index: number, percent: number) {
		const next = percent / 100;
		const other = w.reduce((sum, v, i) => i === index ? sum : sum + v, 0);
		draft.custom_weights = w.map((v, i) => i === index ? next : (1 - next) * (other ? v / other : .5));
	}
</script>
<div class="review">
	{#if offline}<div class="notice" role="status">Offline; keep filling it in, it saves once you are back online.</div>{/if}
	<label>Event name<input bind:value={draft.title} maxlength="500"/></label>
	<TaskLink value={draft.task_id} change={task => draft.task_id = task?.id ?? null} showDetails/>
	<div class="pair"><label>Start time<input type="time" bind:value={start}/></label><label>Duration (minutes)<input type="number" inputmode="numeric" min="1" max="1440" bind:value={draft.duration_min}/></label></div>
	{#if validTime}<small class="span" aria-live="polite">{clock(minute(start))} – {clock(endMin)} · {duration(draft.duration_min)} total</small>{/if}
	<div class="pair"><label>Category<select bind:value={draft.category_id} onchange={() => { draft.custom_weights = null; draft.bucket = null; }}>{#each config.categories.filter((c) => !c.system && (!c.archived || c.id === original.category_id)) as c}<option value={c.id}>{c.name}</option>{/each}</select></label>
	<label>Time bucket<select bind:value={draft.bucket}><option value={null}>Follow category ({BUCKETS[cat.bucket]})</option><option value="necessary">Necessary</option><option value="discretionary">Discretionary</option><option value="sleep">Sleep</option><option value="stolen">Stolen</option></select></label></div>

	<div class="group" role="group" aria-label="Happiness">
		<span class="legend">Happiness<small>{draft.happiness === null ? 'Not rated' : draft.happiness + ' pts'}</small></span>
		<div class="scores">{#each Array.from({ length: 10 }, (_, i) => i + 1) as n}<button aria-pressed={draft.happiness === n} onclick={() => draft.happiness = draft.happiness === n ? null : n}>{n}</button>{/each}</div>
	</div>
	<div class="group" role="group" aria-label="Meaning">
		<span class="legend">Meaning</span>
		<div class="seg">{#each meanings as [id, name]}<button aria-pressed={draft.meaning === id} onclick={() => draft.meaning = draft.meaning === id ? null : id}>{name}</button>{/each}</div>
	</div>
	<div class="group" role="group" aria-label="Experience">
		<span class="legend">Experience<small>multiple allowed</small></span>
		<div class="chips">{#each elements as [id, name]}<button aria-pressed={draft.elements.includes(id)} onclick={() => draft.elements = draft.elements.includes(id) ? draft.elements.filter((v) => v !== id) : [...draft.elements, id]}>{name}</button>{/each}</div>
	</div>
	<TagSelect tags={config.tags} usage={config.tag_usage} selected={draft.tags} change={(ids) => draft.tags = ids} {created} {offline} bind:busy={addingTag}/>
	<label>One-line detail<textarea bind:value={draft.note} maxlength="5000" rows="2" placeholder="Note a moment worth keeping"></textarea></label>

	<div class="more">
		{#if cat.weights.some(Boolean)}
			<details><summary>Fine-tune primary colors</summary>
				<div class="mix"><svg viewBox="0 0 100 80" preserveAspectRatio="none" role="img" aria-label="Adjust primary-color weights" onpointerdown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); mix(e); }} onpointermove={(e) => { if (e.buttons === 1) mix(e); }}>
					<polygon points="50,0 0,80 100,80" fill="var(--line)"/><circle cx="50" cy="4" r="4" fill="#4A90E2"/><circle cx="5" cy="76" r="4" fill="#F5B74F"/><circle cx="95" cy="76" r="4" fill="#E86A58"/>
					<circle cx={50 * w[0] + 100 * w[2]} cy={80 * (1 - w[0])} r="4" fill={entryColor(draft, config.categories)} stroke="black"/>
				</svg><div class="axes">
					{#each ['Growth', 'Connection', 'Body'] as axis, i}
						<label>{axis}<input type="range" aria-label={axis + ' share'} min="0" max="100" value={Math.round(w[i] * 100)} oninput={e => setWeight(i, e.currentTarget.valueAsNumber)}/><output>{Math.round(w[i] * 100)}%</output></label>
					{/each}
				</div></div>
				<button class="btn ghost sm" disabled={!draft.custom_weights} onclick={() => draft.custom_weights = null}>Restore preset</button>
			</details>
		{/if}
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
	.seg { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); width: 100%; }
	.seg button { color: var(--ink); padding: 0 4px; font-size: 13px; min-width: 0; overflow-wrap: anywhere; }
	.chips { display: flex; gap: 6px; flex-wrap: wrap; }
	.chips button { min-height: 40px; padding: 4px 14px; --fill: var(--card); background: var(--pxr); --px: 1px; --frame: var(--line); border: var(--px) solid transparent; color: var(--ink); transition: background-color var(--dur-fast), color var(--dur-fast); }
	.chips [aria-pressed=true], .scores [aria-pressed=true] { --fill: var(--ink); color: var(--on-ink); --frame: var(--ink); }
	.seg [aria-pressed=true] { color: var(--on-ink); }
	.more { border-top: 1px solid var(--line); }
	details { border-bottom: 1px solid var(--line); }
	details[open] { padding-bottom: 12px; }
	summary { cursor: pointer; padding: 12px 0; font-size: 14px; color: var(--ink); min-height: 44px; box-sizing: border-box; }
	.danger { color: var(--danger); min-height: 44px; }
	.mix { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; padding: 6px 0 12px; }
	.mix svg { width: 104px; height: 84px; touch-action: none; overflow: visible; } .axes { flex: 1; min-width: 150px; }
	.axes label { display: grid; align-items: center; grid-template-columns: auto 1fr 4ch; font-size: 13px; gap: 4px; }
	.axes input { min-height: 28px; padding: 0; accent-color: var(--ink); } output { text-align: right; font-variant-numeric: tabular-nums; }
	p { font-size: 13px; color: var(--muted); margin: 0 0 8px; overflow-wrap: anywhere; }
	@media (max-width: 380px) { .scores { grid-template-columns: repeat(5, 1fr); } }
</style>
