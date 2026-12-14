<script lang="ts">
	import FlagGlyph from '#lib/FlagGlyph.svelte';
	import PixelIcon from '#lib/PixelIcon.svelte';
	import { onMount } from 'svelte';
	import TaskNode from '#lib/TaskNode.svelte';
	import type { Task } from '#lib/api.ts';
	import { dayOf } from '#lib/stats.ts';
	import { store } from '#lib/store.svelte.ts';
	import { taxonomy } from '#lib/taxonomy.svelte.ts';
	import { folds, isTaskHidden, setFold, showPrefs, toggleKids, ui } from '#lib/ui.svelte.ts';

	let text = $state('');
	/** Tier picked from the color dots for the next quick-add; null = no tier */
	let pickTier = $state<number | null>(null);
	/** Flag picked for the next quick-add; null = no flag */
	let pickFlag = $state<string | null>(null);
	let day = $state(dayOf(new Date().toISOString()));

	onMount(() => {
		const updateDay = () => (day = dayOf(new Date().toISOString()));
		const timer = setInterval(updateDay, 30_000);
		document.addEventListener('visibilitychange', updateDay);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', updateDay);
		};
	});

	const activeAll = $derived(store.roots(false));
	const delayedAll = $derived(store.roots(true));
	const active = $derived(activeAll.filter((t) => !isTaskHidden(t.id)));
	const delayed = $derived(delayedAll.filter((t) => !isTaskHidden(t.id)));
	const hiddenRoots = $derived([...activeAll, ...delayedAll].filter((t) => isTaskHidden(t.id)));
	// One group per tier in the user's order, then "no tier"; a tier only shows while it has tasks
	const tiers = $derived.by(() => {
		const ids = new Set<number | null>([null]);
		for (const t of [...activeAll, ...delayedAll]) ids.add(t.tier);
		return [...ids].sort((a, b) => taxonomy.rank(a) - taxonomy.rank(b));
	});

	const today = $derived(
		store.live.filter((t) => t.status === 'done' && t.completed_at && dayOf(t.completed_at) === day)
	);
	const todayIds = $derived(new Set(today.map((t) => t.id)));
	const todayRoots = $derived(
		today.filter((t) => !t.parent_id || !todayIds.has(t.parent_id))
			.sort((a, b) => Date.parse(b.completed_at!) - Date.parse(a.completed_at!))
	);

	function add() {
		if (store.add(text, null, { tier: pickTier, flag: pickFlag })) text = '';
	}

</script>

<div class="stack page">
	<header class="head">
		<h1 class="h1">To do</h1>
		<span class="label date">{new Date().toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', weekday: 'short' })}</span>
		<span class="spacer"></span>
		<button class="icon-btn fold" data-testid="toggle-kids" onclick={toggleKids} aria-label={ui.hideKids ? 'Expand all subtasks' : 'Collapse all subtasks'} title={ui.hideKids ? 'Expand all subtasks' : 'Collapse all subtasks'}>
			<PixelIcon name={ui.hideKids ? 'collapse' : 'expand'} size={20} />
		</button>
	</header>

	<div class="quick">
		<input data-testid="quick-add" placeholder="Add a task…" bind:value={text} onkeydown={(e) => e.key === 'Enter' && !e.isComposing && add()} />
		<button class="add-btn" data-testid="quick-submit" disabled={!text.trim()} onclick={add} aria-label="Add">
			<PixelIcon name="plus" size={22} />
		</button>
	</div>
	{#if taxonomy.tiers.length || taxonomy.flags.length}
		<div class="pick-row">
			{#if taxonomy.tiers.length}
				<div class="tier-pick" role="group" aria-label="Tier for the new task" data-testid="quick-tiers">
					{#each taxonomy.tiers as t (t.id)}
						<button
							class="tier-dot"
							style:--c={t.color}
							aria-pressed={pickTier === t.id}
							aria-label={t.name}
							title={t.name}
							onclick={() => (pickTier = pickTier === t.id ? null : t.id)}
						></button>
					{/each}
					<span class="tier-name label">{pickTier == null ? 'No tier' : taxonomy.tierName(pickTier)}</span>
				</div>
			{/if}
			{#if taxonomy.flags.length}
				<div class="flag-pick" role="group" aria-label="Flag for the new task" data-testid="quick-flags">
					{#each taxonomy.flags as f (f.id)}
						<button
							class="flag-btn"
							style:--c={f.color}
							aria-pressed={pickFlag === f.id}
							aria-label={f.name}
							title={f.name}
							onclick={() => (pickFlag = pickFlag === f.id ? null : f.id)}
						><FlagGlyph id={f.id} size={16} /></button>
					{/each}
				</div>
			{/if}
		</div>
	{/if}

	{#if !active.length && !delayed.length && !hiddenRoots.length && !(showPrefs.completed && today.length)}
		<div class="card empty">
			<div class="big">🍬</div>
			<div class="label">No to-dos. Go see your haul in the jar.</div>
		</div>
	{/if}

	{#if active.length}
		<section class="card" data-testid="todo-card">
			{@render tierGroups(active)}
		</section>
	{/if}

	{#if delayed.length}
		<section class="card">
			{@render fold('Delayed', delayed.length, folds.delayed, () => setFold('delayed', !folds.delayed))}
			{#if folds.delayed}
				{@render tierGroups(delayed)}
			{/if}
		</section>
	{/if}

	{#if showPrefs.completed}
		<section class="card" data-testid="today-done">
			{@render fold('Completed today', today.length, folds.today, () => setFold('today', !folds.today))}
			{#if folds.today}
				{#each todayRoots as t (t.id)}
					<TaskNode id={t.id} completed={todayIds} />
				{:else}
					<p class="label no-completions">Nothing completed today yet</p>
				{/each}
			{/if}
		</section>
	{/if}

	{#if hiddenRoots.length}
		<section class="card" data-testid="hidden-card">
			{@render fold('Hidden tasks', hiddenRoots.length, folds.hidden, () => setFold('hidden', !folds.hidden))}
			{#if folds.hidden}
				{@render tierGroups(hiddenRoots)}
			{/if}
		</section>
	{/if}
</div>

{#snippet tierGroups(tasks: Task[])}
	{#each tiers as tier (tier)}
		{@const group = tasks.filter((t) => t.tier === tier)}
		{#if group.length}
			<div data-sort-tier={tier ?? 'none'}>
				{#each group as t (t.id)}
					<TaskNode id={t.id} sortable={group.length > 1} />
				{/each}
			</div>
		{/if}
	{/each}
{/snippet}

{#snippet fold(label: string, count: number, open: boolean, toggle: () => void)}
	<button class="section-fold" aria-expanded={open} onclick={toggle}>
		<span class="h2">{label}</span>
		<span class="section-count">{count}</span>
		<PixelIcon name="chevron-right" size={18} class={open ? 'down' : ''} />
	</button>
{/snippet}


<style>
	.head { display: flex; align-items: center; gap: 8px; padding: 2px 2px 0; }
	.head .date { margin-top: 4px; }
	.head .fold { width: 36px; height: 36px; background: transparent; }
	.quick { display: flex; gap: 8px; }
	.quick input { flex: 1; min-width: 0; height: 46px; --px: 1px; --frame: var(--line); border: var(--px) solid transparent; --fill: var(--card); background: var(--pxr); padding: 0 16px; font-size: 16px; outline: none; }
	.quick input:focus { --frame: var(--pink); }
	.add-btn { width: 46px; height: 46px; --fill: var(--pink); --frame: var(--fill); border: var(--px) solid transparent; background: var(--pxr); color: var(--on-pink); display: grid; place-items: center; flex: none; }
	.add-btn:disabled { opacity: .45; }
	.pick-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 0 6px; margin-top: -4px; }
	.tier-pick { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
	.flag-pick { display: flex; align-items: center; gap: 4px; margin-left: auto; }
	.flag-btn { width: 32px; height: 32px; border-radius: 0; display: grid; place-items: center; flex: none; color: var(--c); opacity: .4; transition: opacity var(--dur-fast, .12s); }
	.flag-btn:hover { opacity: .7; }
	.flag-btn[aria-pressed='true'] { opacity: 1; box-shadow: inset 0 0 0 2px var(--ink); }
	.tier-dot { width: 32px; height: 32px; border-radius: 0; display: grid; place-items: center; flex: none; }
	.tier-dot::before { content: ''; width: 18px; height: 18px; background: var(--c); box-shadow: inset 0 0 0 1px #0000001a; transition: transform var(--dur-fast, .12s); }
	.tier-dot[aria-pressed='true']::before { transform: scale(1.15); box-shadow: 0 0 0 2px var(--card), 0 0 0 4px var(--ink); }
	.tier-name { margin-left: 6px; font-size: 13px; }
	.empty { text-align: center; padding: 28px 12px; }
	.section-fold { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 44px; padding: 0 2px; text-align: left; }
	.section-fold .h2 { margin: 0; }
	.section-fold :global(svg) { margin-left: auto; color: var(--muted); transition: transform .18s; }
	.section-fold :global(svg.down) { transform: rotate(90deg); }
	.section-count { color: var(--muted); font-size: 13px; font-variant-numeric: tabular-nums; }
	[data-testid='today-done'] .section-count { padding: 2px 8px; --px: 2px; clip-path: var(--pxclip); background: var(--pink-soft); color: var(--pink-ink); }
	.no-completions { margin: 4px 2px 8px; }
</style>
