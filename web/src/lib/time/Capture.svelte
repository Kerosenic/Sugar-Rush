<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { errorText } from '#lib/api.ts';
	import { outbox } from './outbox.svelte.ts';
	import { clock, minute, duration, time, type Config, type Slot, type Entry, type Tag } from './client.ts';
	import TagSelect from './TagSelect.svelte';
	import TaskLink from './TaskLink.svelte';
	let { config, date, slot, saved, skip, created, offline = false, busy = $bindable(false) }: {
		config: Config; date: string; slot: Slot; saved: (newEntries: Entry[]) => void; skip: (start: number, end: number) => void;
		created: (tag: Tag) => void; offline?: boolean; busy?: boolean;
	} = $props();

	const STEPS = ['Time', 'Category', 'Event', 'Ratings'];
	const SCALES = [{ key: 'happiness', label: 'Happiness' }, { key: 'meaning', label: 'Meaning' }] as const;
	const PRESETS: Record<number, number[]> = { 5: [5, 10, 15, 20, 30, 45, 60], 10: [10, 20, 30, 40, 60, 90, 120], 15: [15, 30, 45, 60, 90, 120] };

	let start = $state(untrack(() => clock(slot.start)));
	let length = $state(0);
	let typed = '';
	let step = $state(0), categoryIndex = $state(0), title = $state(''), task = $state<string | null>(null);
	let ratings = $state<{ happiness: number | null; meaning: number | null }>({ happiness: null, meaning: null });
	let tags = $state<string[]>([]), note = $state(''), addingTag = $state(false), err = $state('');
	let submitted = false;
	let history = $state<string[] | null>(null);
	let input = $state<HTMLInputElement>();
	let preview: HTMLDivElement;
	let choiceRequest = 0;
	const key = crypto.randomUUID();
	const fine = typeof matchMedia !== 'undefined' && matchMedia('(pointer: fine)').matches;

	const begin = $derived(minute(start));
	const limit = $derived(slot.end === 1440 ? 2880 : slot.end);
	const finish = $derived(begin + length);
	const valid = $derived(length > 0 && length <= 1440 && begin >= slot.start && begin < slot.end && finish <= limit);
	const endText = $derived(Number.isFinite(begin) && length ? clock(finish % 1440) : '');
	// Quick capture lists usable categories only: 'Skipped' comes from the skip button alone, archived custom categories never show
	const palette = $derived(config.categories.filter((c) => !c.system && !c.archived));
	const cat = $derived(palette[categoryIndex] ?? palette[0]);
	const suggestions = $derived([...new Set([...(history ?? []), ...cat.titles])].slice(0, 10));

	// 'Until now': the most common way to log a stretch that just ended
	const now = $derived.by(() => {
		if (date !== config.today) return null;
		const parts = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: config.time_zone ?? 'Asia/Shanghai' }).formatToParts(new Date());
		const m = Number(parts.find((p) => p.type === 'hour')?.value) * 60 + Number(parts.find((p) => p.type === 'minute')?.value);
		return m > begin && m <= slot.end ? m : null;
	});
	const chips = $derived.by(() => {
		const list: { label: string; minutes: number }[] = (PRESETS[config.settings.unit_min] ?? PRESETS[10])
			.filter((m) => begin + m <= limit && (slot.end === 1440 || begin + m <= slot.end))
			.map((m) => ({ label: m < 60 ? m + ' min' : m / 60 + ' h', minutes: m }));
		if (now !== null && !list.some((c) => c.minutes === now - begin)) list.unshift({ label: 'Until now ' + clock(now), minutes: now - begin });
		const rest = slot.end - begin;
		if (rest > 0 && slot.end !== 1440 && !list.some((c) => c.minutes === rest)) list.push({ label: 'Until ' + clock(slot.end), minutes: rest });
		return list;
	});

	function goStep(n: number) {
		step = n;
		err = '';
		if (n === 2 && fine) void tick().then(() => input?.focus());
		else preview.focus({ preventScroll: true });
	}
	function next() { if (valid) goStep(1); else err = 'Pick a start and end inside this free slot'; }
	function pick(minutes: number) { length = minutes; typed = ''; next(); }
	function setEnd(value: string) {
		let m = minute(value);
		if (!Number.isFinite(m) || !Number.isFinite(begin)) { length = 0; typed = ''; return; }
		if (m <= begin && slot.end === 1440) m += 1440;
		length = Math.max(0, m - begin);
		typed = '';
	}
	async function choose(i: number) {
		const request = ++choiceRequest;
		categoryIndex = i; history = null; goStep(2);
		// Freeze the options before showing them: a late history load must not swap an option between finger down and up
		let timer: ReturnType<typeof setTimeout> | undefined;
		const names = offline ? [] : await Promise.race([
			time.suggestions(palette[i].id).catch(() => [] as string[]),
			new Promise<string[]>(resolve => { timer = setTimeout(() => resolve([]), 240); })
		]);
		clearTimeout(timer);
		if (request === choiceRequest) history = names;
	}
	function named(name: string) { if (name.trim()) { title = name.trim(); goStep(3); } }
	function save() {
		if (busy || addingTag || submitted || !valid) return;
		busy = true; err = '';
		try {
			const result = outbox.add({ date, start_min: begin, duration_min: length, category_id: cat.id, title, task_id: task, ...ratings, tags, note }, key);
			submitted = true;
			saved(result);
			busy = false;
		} catch (e) { err = errorText(e); busy = false; submitted = false; }
	}
	function keyboard(e: KeyboardEvent) {
		if (busy || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.key === 'Tab' || e.key === 'Escape') return;
		const k = e.key;
		if (e.target instanceof HTMLTextAreaElement) return;
		if (e.target instanceof HTMLInputElement) {
			// Backspace in an empty event name goes back one step
			if (step === 2 && k === 'Backspace' && e.target === input && !title) { e.preventDefault(); goStep(1); }
			return;
		}
		if (k === 'Enter' && e.target instanceof HTMLButtonElement) return;
		if (step === 0 && /^\d$/.test(k)) { typed = (typed + k).slice(-4); length = Number(typed); }
		else if (step === 0 && k === 'Backspace') { typed = typed.slice(0, -1); length = Number(typed); }
		else if (step === 0 && k === 'Enter') next();
		else if (step === 1 && /^[a-z]$/i.test(k) && k.toLowerCase().charCodeAt(0) - 97 < palette.length) choose(k.toLowerCase().charCodeAt(0) - 97);
		else if (step === 1 && ['ArrowDown', 'ArrowRight', 'ArrowLeft', 'ArrowUp'].includes(k)) {
			const count = palette.length;
			const offset = k === 'ArrowDown' ? 2 : k === 'ArrowUp' ? -2 : k === 'ArrowRight' ? 1 : -1;
			categoryIndex = (categoryIndex + offset + count) % count;
		}
		else if (step === 1 && k === 'Enter') choose(categoryIndex);
		else if (step === 2 && k.length === 1 && k !== ' ') { input?.focus(); return; }
		else if (step === 3 && /^\d$/.test(k)) ratings.happiness = Number(k) || 10;
		else if (step === 3 && k === 'Enter') save();
		else if (step > 0 && k === 'Backspace') goStep(step - 1);
		else return;
		e.preventDefault();
	}
</script>
<svelte:window onkeydown={keyboard}/>
<div class="capture">
	<div class="steps">{#each STEPS as label, i}<button disabled={busy || i >= step} aria-current={i === step ? 'step' : undefined} class:on={i === step} class:past={i < step} onclick={() => goStep(i)}>{label}</button>{/each}</div>
	<div class="preview" tabindex="-1" bind:this={preview}>
		<span>{start}{endText ? ' → ' + endText : ''}{finish >= 1440 ? ' next day' : ''}</span>
		<small>{length ? duration(length) : 'Choose duration'}{step >= 1 ? ' · ' + cat.name : ''}</small>
	</div>
	{#if offline}<div class="notice" role="status">Offline; entries are saved on this device and upload once you are back online.</div>{/if}
	{#key step}<div class="step-body">
	{#if step === 0}
		<div class="times">
			<label>Start time<input type="time" bind:value={start}/></label>
			<label>End time<input type="time" value={endText} onchange={(e) => setEnd(e.currentTarget.value)}/></label>
		</div>
		<div class="chips">{#each chips as c (c.label)}<button class:selected={length === c.minutes} onclick={() => pick(c.minutes)}>{c.label}</button>{/each}</div>
		{#if fine}<small class="tip">You can also type the minutes directly and press Enter</small>{/if}
		<div class="sheet-foot">
			<button class="btn ghost sm" title="Forgot to log it or would rather not: blocks this span out without counting it" disabled={busy || !(begin >= slot.start && begin < slot.end) || (length > 0 && !valid)}
				onclick={() => skip(begin, length ? finish : slot.end)}>Skip {length ? 'this span' : 'until ' + clock(slot.end)}</button>
			<button class="btn sm grow" disabled={!valid} onclick={next}>Next</button>
		</div>
	{:else if step === 1}
		<div class="palette">{#each palette as c, i}<button class:selected={categoryIndex === i} onclick={() => choose(i)}><i style:background={c.color}></i><span>{c.name}</span>{#if fine && i < 26}<kbd>{String.fromCharCode(65 + i)}</kbd>{/if}</button>{/each}</div>
	{:else if step === 2}
		<form onsubmit={(e) => { e.preventDefault(); named(title); }}>
			<input bind:this={input} aria-label="Event name" placeholder="What did you do?" enterkeyhint="next" bind:value={title} maxlength="500"/>
			<button class="btn sm" disabled={!title.trim()}>Next</button>
		</form>
		{#if history !== null}
			<div class="chips">{#each suggestions as name (name)}<button onclick={() => named(name)}>{name}</button>{/each}</div>
		{:else}<small role="status">Loading common events…</small>{/if}
		<TaskLink value={task} category={cat} change={linked => { task = linked?.id ?? null; if (linked && !title.trim()) title = linked.title; }}/>
	{:else}
		<strong class="named">{title}</strong><small>All optional; you can still change them in review</small>
		{#each SCALES as s (s.key)}
			<div class="group" role="group" aria-label={s.label}>
				<span class="legend">{s.label}<small>{ratings[s.key] === null ? 'Not rated' : ratings[s.key] + ' / 10'}</small></span>
				<div class="scores">{#each Array.from({ length: 10 }, (_, i) => i + 1) as n}<button disabled={busy} aria-pressed={ratings[s.key] === n} onclick={() => ratings[s.key] = ratings[s.key] === n ? null : n}>{n}</button>{/each}</div>
			</div>
		{/each}
		<TagSelect tags={config.tags} usage={config.tag_usage} selected={tags} change={(ids) => tags = ids} {created} {offline} bind:busy={addingTag}/>
		<label>Note<textarea bind:value={note} maxlength="5000" rows="2" placeholder="Note (optional)"></textarea></label>
		<div class="sheet-foot"><button class="btn sm block" disabled={busy || addingTag} onclick={save}>Save</button></div>
	{/if}
	</div>{/key}
	{#if err}<div role="alert" class="notice warn">{err}</div>{/if}
</div>
<style>
	.capture { min-height: min(330px, 60dvh); display: flex; flex-direction: column; gap: 14px; }
	.step-body { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: 12px; }
	@media (prefers-reduced-motion: no-preference) { .step-body { animation: rise var(--dur) var(--ease) both; } }
	.steps, .chips, form { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
	.steps { --fill: var(--soft); --px: 2px; --frame: var(--fill); border: var(--px) solid transparent; background: var(--pxr); gap: 0; padding: 3px; flex-wrap: nowrap; }
	.steps button { flex: 1; min-height: 34px; font-size: 13px; color: var(--muted); transition: background-color var(--dur-fast), color var(--dur-fast); --fill: transparent; --frame: var(--fill); border: var(--px) solid transparent; background: var(--pxr); }
	.steps .past { color: var(--ink); }
	.steps .on { --fill: var(--ink); color: var(--on-ink); font-weight: 500; }
	.preview { display: grid; gap: 2px; outline: 0; }
	.preview span { font-size: 24px; font-variant-numeric: tabular-nums; letter-spacing: -.01em; }
	.preview small { overflow-wrap: anywhere; }
	small, kbd { color: var(--muted); font-size: 13px; }
	.tip { margin-top: -4px; }
	.grow { flex: 1; }
	.named { font-weight: 500; font-size: 17px; overflow-wrap: anywhere; margin-bottom: -6px; }
	.times { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
	label, .group { display: grid; min-width: 0; gap: 4px; font-size: 13px; color: var(--muted); }
	.legend { display: flex; justify-content: space-between; align-items: baseline; }
	.legend small { font-size: 12px; font-variant-numeric: tabular-nums; }
	input { width: 100%; min-width: 0; --px: 1px; --frame: var(--line); border: var(--px) solid transparent; min-height: 44px; --fill: var(--soft); background: var(--pxr); padding: 5px 12px; font-size: 16px; color: var(--ink); outline: none; }
	input:focus, textarea:focus { --frame: var(--ink); --fill: var(--card); }
	textarea { width: 100%; min-width: 0; --px: 1px; --frame: var(--line); border: var(--px) solid transparent; min-height: 66px; --fill: var(--soft); background: var(--pxr); padding: 8px 12px; font: inherit; font-size: 16px; color: var(--ink); outline: none; resize: vertical; field-sizing: content; }
	form input { flex: 1; }
	.scores, .palette { display: grid; gap: 6px; }
	.scores { grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 4px; }
	@media (max-width: 380px) { .scores { grid-template-columns: repeat(5, 1fr); } } .palette { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	.scores button, .chips button, .palette button { min-height: 44px; --fill: var(--soft); background: var(--pxr); --px: 1px; --frame: var(--line); border: var(--px) solid transparent; transition: border-color var(--dur-fast), background-color var(--dur-fast); }
	.chips button { padding: 4px 14px; max-width: 100%; overflow-wrap: anywhere; font-size: 14px; }
	.palette .selected, .chips .selected { --frame: var(--ink); --fill: var(--card); }
	.scores button { min-height: 40px; color: var(--ink); font-variant-numeric: tabular-nums; }
	.scores [aria-pressed=true] { --fill: var(--ink); color: var(--on-ink); --frame: var(--ink); }
	.step-body button:disabled { opacity: .45; cursor: default; }
	@media (hover: hover) { .step-body button:not(.btn):not(:disabled):hover { border-color: var(--ink); } }
	.palette button { display: flex; align-items: center; gap: 8px; text-align: left; padding: 8px 10px; font-size: 14px; }
	.palette span { min-width: 0; overflow-wrap: anywhere; }
	i { width: 12px; height: 12px; --px: 1px; clip-path: var(--pxclip); flex: none; } kbd { margin-left: auto; font-family: inherit; font-size: 12px; }
</style>
