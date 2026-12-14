<script lang="ts">
	import PixelIcon from '#lib/PixelIcon.svelte';
	import { openTask } from '#lib/task-sheet.ts';
	import { goto } from '$app/navigation';
	import Jar, { SUBTASK_COLOR } from '#lib/Jar.svelte';
	import Heatmap from '#lib/Heatmap.svelte';
	import { store } from '#lib/store.svelte.ts';
	import { addDays, candiesOn, statsFrom } from '#lib/stats.ts';
	import { taxonomy } from '#lib/taxonomy.svelte.ts';
	import { favorites } from '#lib/favorites.svelte.ts';
	import { offlineDays } from '#lib/offline-days.svelte.ts';
	import { gameStore } from '#lib/game/game.svelte.ts';
	import MemoryCard from '#lib/MemoryCard.svelte';
	import { onMount } from 'svelte';
	import { folds, showPrefs, setFold } from '#lib/ui.svelte.ts';

	// Computed straight from the local task table: instant, works offline, updates the moment you check something off (no network)
	// Offline days are left out of every number, the heatmap counts and the timeline
	const s = $derived(statsFrom(Object.values(store.tasks), new Date(), offlineDays.set));

	// A row of jars behind the arrows, oldest on the left: past days' jars ... today's jar, then the rainbow (favorites) jar.
	// `offset` is days from today (negative = past days), and 1 is the rainbow jar
	let offset = $state(0);
	const view = $derived(offset > 0 ? 'rainbow' : offset === 0 ? 'today' : 'past');
	const day = $derived(addDays(s.today, Math.min(offset, 0)));
	// History starts at the first day anything was completed
	const firstDay = $derived(Object.keys(s.heat).sort()[0] ?? s.today);
	// Offline days get a grey card only with Settings > Features > Offline jars on; otherwise the arrows skip them both ways
	const skipped = (o: number) => !showPrefs.offlineCard && offlineDays.has(addDays(s.today, o));
	/** Nearest earlier jar that is not skipped (from the rainbow jar that may be today); null at the start of history */
	const earlier = (from: number) => {
		for (let o = Math.min(from - 1, 0); addDays(s.today, o) >= firstDay; o--) if (!skipped(o)) return o;
		return null;
	};
	const prevOffset = $derived(earlier(offset));
	const nextOffset = $derived.by(() => {
		if (offset >= 1) return null;
		for (let o = offset + 1; o <= 0; o++) if (!skipped(o)) return o;
		return 1;
	});
	// The shown day is skipped (today is offline on arrival, or the day was just called offline): move to the latest
	// online jar before it, else the rainbow jar
	$effect(() => {
		if (offset <= 0 && skipped(offset)) offset = earlier(offset) ?? 1;
	});
	const canPrev = $derived(prevOffset !== null);
	const prev = () => { if (prevOffset !== null) offset = prevOffset; };
	const next = () => { if (nextOffset !== null) offset = nextOffset; };
	/** The shown day is offline (only stays on screen with the offline card setting on) */
	const dayOff = $derived(view !== 'rainbow' && offlineDays.has(day));
	const pastCandies = $derived(view === 'past' && !dayOff ? candiesOn(Object.values(store.tasks), day) : []);
	const dayCandies = $derived(view === 'past' ? pastCandies : s.candies);
	const dayTitle = $derived.by(() => {
		if (offset === -1) return "Yesterday's jar";
		const d = new Date(day + 'T00:00:00Z');
		const sameYear = day.slice(0, 4) === s.today.slice(0, 4);
		return d.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: sameYear ? undefined : 'numeric' });
	});

	// Day jar legend: counts of the shown day's candies; done subtasks get their own entry instead of adding to their tier's count
	const dayByTier = $derived.by(() => {
		const out: Record<string, number> = {};
		for (const c of dayCandies) if (!c.sub) out[c.tier == null ? 'other' : String(c.tier)] = (out[c.tier == null ? 'other' : String(c.tier)] ?? 0) + 1;
		return out;
	});
	const subsDone = $derived(dayCandies.filter((c) => c.sub).length);
	// Rainbow candies, newest remembered first (the jar drops them in order)
	const rainbow = $derived([...favorites.candies].reverse());
	// Remount the rainbow jar only when its set changes, so a removal or addition re-settles the pile
	const rainbowKey = $derived(rainbow.map((c) => c.id).join(','));
	let memory = $state<string | null>(null);
	let jar = $state<{ shake: () => void }>();

	onMount(() => {
		void favorites.refresh();
		void offlineDays.refresh();
	});

	// Heatmap click: call the day offline or bring it back; the server moves its game points, so refetch the balance
	async function toggleDay(d: string) {
		if (await offlineDays.toggle(d)) void gameStore.refresh();
	}

	const timeline = $derived(s.timeline.filter((t) => folds.jarSubs || !t.parent_id));

	const fmt = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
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
			<button class="arrow tap" aria-label="Previous jar" title="Previous jar" data-testid="jar-prev" disabled={!canPrev} onclick={prev}>
				<PixelIcon name="chevron-left" size={20} />
			</button>
			<div class="jarslot">
				{#if dayOff}
					<div class="jartitle" data-testid="jar-title">{view === 'today' ? "Today's jar" : dayTitle}</div>
					<div class="offcard" data-testid="jar-offline">
						<PixelIcon name="moon" size={28} />
						<b>Offline</b>
						<span class="label">This day is left out of the jar, logs and stats.</span>
					</div>
				{:else if view === 'today'}
					<div class="jartitle" data-testid="jar-title">Today's jar</div>
					<Jar bind:this={jar} candies={s.candies} onclick={(id) => openTask(id)} label="Today's candy jar" />
				{:else if view === 'past'}
					<div class="jartitle" data-testid="jar-title">{dayTitle}</div>
					<!-- Remount per day so switching days drops a fresh pile instead of merging into the last one -->
					{#key day}
						<Jar bind:this={jar} candies={pastCandies} layoutKey="candy-jar-past-layout" onclick={(id) => openTask(id)} label="Candy jar for {day}" />
					{/key}
				{:else}
					<div class="jartitle" data-testid="jar-title">Rainbow jar <span class="label">· {rainbow.length}/{favorites.max}</span></div>
					{#key rainbowKey}
						<Jar bind:this={jar} candies={rainbow} rainbow fitAll layoutKey="candy-rainbow-layout" label="Rainbow jar" onclick={(id) => (memory = id)} />
					{/key}
				{/if}
				{#if showPrefs.shake && !dayOff && (view === 'rainbow' ? rainbow.length : dayCandies.length)}
					<button class="pill-btn" data-testid="jar-shake" onclick={() => jar?.shake()}>Shake jar</button>
				{/if}
			</div>
			<button class="arrow tap" aria-label="Next jar" title="Next jar" data-testid="jar-next" disabled={view === 'rainbow'} onclick={next}>
				<PixelIcon name="chevron-right" size={20} />
			</button>
		</div>
		<div class="legend row wrap-row">
			{#if dayOff}
				<span class="label hint">Called offline. Click the day in Daily completions to bring it back online.</span>
			{:else if view !== 'rainbow'}
				{#if dayCandies.length}
					{#each taxonomy.tiers as t (t.id)}
						<span class="label"><i style="background:{t.color}"></i>{t.name} · {dayByTier[String(t.id)] ?? 0}</span>
					{/each}
					{#if dayByTier.other}<span class="label"><i style="background:#d6c2f7"></i>No tier · {dayByTier.other}</span>{/if}
					{#if subsDone}<span class="label"><i style="background:{SUBTASK_COLOR}"></i>Subtasks · {subsDone}</span>{/if}
				{:else if view === 'past'}
					<span class="label hint">Nothing finished on this day.</span>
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
		<Heatmap heat={s.heat} today={s.today} offline={offlineDays.set} ontoggle={toggleDay} />
	</div>

	{#if showPrefs.history}
	<div class="card" data-testid="jar-timeline">
		<div class="row" style="margin-bottom:8px">
			<div class="h2" style="margin:0">Completion timeline</div>
			<span class="spacer"></span>
			<button class="pill-btn" data-testid="toggle-subs" onclick={() => setFold('jarSubs', !folds.jarSubs)}>{folds.jarSubs ? 'Main tasks only' : 'Show subtasks'}</button>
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
	{/if}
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
	.arrow { flex: none; width: 44px; height: 44px; display: grid; place-items: center; color: var(--muted); --fill: var(--soft); --frame: var(--fill); border: var(--px) solid transparent; background: var(--pxr); }
	.arrow:hover:not(:disabled) { color: var(--ink); }
	.arrow:disabled { opacity: 0.35; cursor: default; }
	.hint { max-width: 260px; text-align: center; }
	.offcard { width: 100%; aspect-ratio: 1 / 1.1; max-width: 240px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; text-align: center; padding: 16px;
		color: var(--muted); --fill: color-mix(in srgb, var(--muted) 18%, var(--card)); --frame: var(--line); border: var(--px) solid transparent; background: var(--pxr); }
	.offcard b { font-size: 18px; font-weight: 500; color: var(--ink); }
	/* Rainbow jar view: a faint pastel rainbow border on the card */
	.jarcard.rainbow { border-color: transparent; background: linear-gradient(var(--card), var(--card)) padding-box, linear-gradient(120deg, #ffb3c7, #ffd6a5, #fdffb6, #caffbf, #9bf6ff, #a0c4ff, #bdb2ff, #ffc6ff) border-box; }
	.legend i { display: inline-block; width: 10px; height: 10px; clip-path: var(--notch1); margin-right: 6px; }
	.pill-btn { font-size: 13px; color: var(--pink-ink); --fill: var(--pink-soft); --px: 2px; --frame: var(--fill); border: var(--px) solid transparent; background: var(--pxr); padding: 6px 12px; }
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
