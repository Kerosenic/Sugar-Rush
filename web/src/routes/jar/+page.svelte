<script lang="ts">
	import { openTask } from '#lib/task-sheet.ts';
	import { goto } from '$app/navigation';
	import Jar, { SUBTASK_COLOR } from '#lib/Jar.svelte';
	import Heatmap from '#lib/Heatmap.svelte';
	import { store } from '#lib/store.svelte.ts';
	import { statsFrom } from '#lib/stats.ts';
	import { taxonomy } from '#lib/taxonomy.svelte.ts';
	import { favorites } from '#lib/favorites.svelte.ts';
	import MemoryCard from '#lib/MemoryCard.svelte';
	import { onMount } from 'svelte';

	// Computed straight from the local task table: instant, works offline, updates the moment you check something off (no network)
	const s = $derived(statsFrom(Object.values(store.tasks)));

	// Today's jar legend: counts of today's candies; done subtasks get their own entry instead of adding to their tier's count
	const todayByTier = $derived.by(() => {
		const out: Record<string, number> = {};
		for (const c of s.candies) if (!c.sub) out[c.tier == null ? 'other' : String(c.tier)] = (out[c.tier == null ? 'other' : String(c.tier)] ?? 0) + 1;
		return out;
	});
	const subsDone = $derived(s.candies.filter((c) => c.sub).length);

	// Two jars side by side behind the arrows: today's candy jar and the rainbow (favorites) jar
	let view = $state<'today' | 'rainbow'>('today');
	const flip = () => (view = view === 'today' ? 'rainbow' : 'today');
	// Rainbow candies, newest remembered first (the jar drops them in order)
	const rainbow = $derived([...favorites.candies].reverse());
	// Remount the rainbow jar only when its set changes, so a removal or addition re-settles the pile
	const rainbowKey = $derived(rainbow.map((c) => c.id).join(','));
	let memory = $state<string | null>(null);
	let jar = $state<{ shake: () => void }>();

	onMount(() => void favorites.refresh());

	let showSubs = $state(false);
	const timeline = $derived(s.timeline.filter((t) => showSubs || !t.parent_id));

	const fmt = (iso: string) => new Date(iso).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
</script>

<div class="stack page">
	<header class="head">
		<h1 class="h1">Candy jar</h1>
	</header>

	<div class="card stats">
		<div class="cell"><b>{s.today_done}</b><span>Today</span></div>
		<div class="cell"><b>{s.week_done}</b><span>This week</span></div>
		<div class="cell"><b>{s.streak}</b><span>Streak</span></div>
		<div class="cell"><b>{s.total}</b><span>Total</span></div>
	</div>

	<div class="card jarcard" class:rainbow={view === 'rainbow'}>
		<div class="switcher">
			<button class="arrow tap" aria-label="Previous jar" title="Previous jar" data-testid="jar-prev" onclick={flip}>
				<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 6-6 6 6 6" /></svg>
			</button>
			<div class="jarslot">
				{#if view === 'today'}
					<div class="jartitle" data-testid="jar-title">Today's jar</div>
					<Jar bind:this={jar} candies={s.candies} onclick={(id) => openTask(id)} label="Today's candy jar" />
				{:else}
					<div class="jartitle" data-testid="jar-title">Rainbow jar <span class="label">· {rainbow.length}/{favorites.max}</span></div>
					{#key rainbowKey}
						<Jar bind:this={jar} candies={rainbow} rainbow fitAll layoutKey="candy-rainbow-layout" label="Rainbow jar" onclick={(id) => (memory = id)} />
					{/key}
				{/if}
				{#if view === 'today' ? s.candies.length : rainbow.length}
					<button class="pill-btn" data-testid="jar-shake" onclick={() => jar?.shake()}>Shake jar</button>
				{/if}
			</div>
			<button class="arrow tap" aria-label="Next jar" title="Next jar" data-testid="jar-next" onclick={flip}>
				<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6" /></svg>
			</button>
		</div>
		<div class="legend row wrap-row">
			{#if view === 'today'}
				{#if s.candies.length}
					{#each taxonomy.tiers as t (t.id)}
						<span class="label"><i style="background:{t.color}"></i>{t.name} · {todayByTier[String(t.id)] ?? 0}</span>
					{/each}
					{#if todayByTier.other}<span class="label"><i style="background:#d6c2f7"></i>No tier · {todayByTier.other}</span>{/if}
					{#if subsDone}<span class="label"><i style="background:{SUBTASK_COLOR}"></i>Subtasks · {subsDone}</span>{/if}
				{:else}
					<span class="label hint">Nothing yet today. Every task you finish drops a candy in here, and the jar starts fresh each morning.</span>
				{/if}
			{:else if rainbow.length}
				<span class="label hint">Your keepsakes. They stay until you take them out. Tap one to open its memory card.</span>
			{:else}
				<span class="label hint">Empty for now. Tap a candy in today's jar and choose ”Remember forever“ to keep a task you're proud of.</span>
			{/if}
		</div>
	</div>

	<div class="card">
		<div class="h2">Daily completions</div>
		<Heatmap heat={s.heat} today={s.today} />
	</div>

	<div class="card">
		<div class="row" style="margin-bottom:8px">
			<div class="h2" style="margin:0">Completion timeline</div>
			<span class="spacer"></span>
			<button class="pill-btn" data-testid="toggle-subs" onclick={() => (showSubs = !showSubs)}>{showSubs ? 'Main tasks only' : 'Show subtasks'}</button>
			<button class="label link" onclick={() => goto('/done')}>All ›</button>
		</div>
		{#if timeline.length}
			{#each timeline.slice(0, 30) as t (t.id)}
				<button class="line" class:sub={t.parent_id} onclick={() => openTask(t.id)}>
					<span class="time label">{fmt(t.completed_at)}</span>
					{#if !t.parent_id && t.tier}<span class="pill tier" style:--tier-color={taxonomy.tierColor(t.tier)}>{taxonomy.tierName(t.tier)}</span>{/if}
					<span class="tt">{t.title}</span>
				</button>
			{/each}
		{:else}
			<div class="label">Nothing completed yet. Go tick your first candy in the list.</div>
		{/if}
	</div>
</div>

{#if memory}
	{#key memory}
		<MemoryCard id={memory} close={() => (memory = null)} />
	{/key}
{/if}

<style>
	.head { display: flex; align-items: center; padding: 2px 2px 0; }
	.stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); padding: 10px 4px; }
	.cell { display: flex; flex-direction: column; align-items: center; gap: 1px; border-right: 1px solid var(--line); }
	.cell:last-child { border-right: 0; }
	.cell b { font-size: 22px; font-weight: 500; font-variant-numeric: tabular-nums; line-height: 1.2; }
	.cell span { font-size: 11px; color: var(--muted); }
	@media (max-width: 899px) {
		.jarcard { padding: 8px; gap: 8px; }
		.jarcard :global(.jarwrap) { max-width: 210px; }
	}
	.jarcard { display: flex; flex-direction: column; align-items: center; gap: 12px; background: var(--card); border-color: var(--pink-line); }
	.legend { justify-content: center; }
	.switcher { display: flex; align-items: center; justify-content: center; gap: 4px; width: 100%; }
	.jarslot { flex: 1; min-width: 0; max-width: 320px; display: flex; flex-direction: column; align-items: center; gap: 4px; }
	.jartitle { font-size: 14px; font-weight: 500; }
	.arrow { flex: none; width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; color: var(--muted); background: var(--soft); }
	.arrow:hover { color: var(--ink); }
	.hint { max-width: 260px; text-align: center; }
	/* Rainbow jar view: a faint pastel rainbow border on the card */
	.jarcard.rainbow { border-color: transparent; background: linear-gradient(var(--card), var(--card)) padding-box, linear-gradient(120deg, #ffb3c7, #ffd6a5, #fdffb6, #caffbf, #9bf6ff, #a0c4ff, #bdb2ff, #ffc6ff) border-box; }
	.legend i { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; }
	.pill-btn { font-size: 13px; color: var(--pink-ink); background: var(--pink-soft); border-radius: 999px; padding: 6px 12px; }
	.line { display: flex; align-items: baseline; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--line); width: 100%; text-align: left; }
	.tier { background: color-mix(in srgb, var(--tier-color) 22%, var(--card)); color: color-mix(in srgb, var(--tier-color) 60%, var(--ink)); }
	.line:last-child { border-bottom: 0; }
	.line.sub { padding-left: 20px; }
	.line.sub .tt { color: var(--muted); font-size: 14px; }
	.time { width: 88px; flex: none; font-variant-numeric: tabular-nums; }
	.tt { min-width: 0; overflow-wrap: anywhere; }
	.link { text-decoration: underline; }
	@media (min-width: 900px) {
		.jarcard { flex-direction: row; align-items: center; justify-content: center; gap: 32px; padding: 24px 32px; }
		.legend { flex-direction: column; justify-content: flex-start; gap: 10px; }
		.switcher { width: auto; flex: 0 1 420px; }
		.hint { text-align: left; }
		.stats { padding: 14px 8px; }
		.cell b { font-size: 26px; }
	}
</style>
