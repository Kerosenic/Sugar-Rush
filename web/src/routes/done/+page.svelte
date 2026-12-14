<script lang="ts">
	import PixelIcon from '#lib/PixelIcon.svelte';
	import { openTask } from '#lib/task-sheet.ts';
	// Done: every completed task grouped by completion date, newest first
	import { store } from '#lib/store.svelte.ts';
	import { taxonomy } from '#lib/taxonomy.svelte.ts';
	import { offlineDays } from '#lib/offline-days.svelte.ts';
	import { onMount } from 'svelte';

	let tier = $state<number | 'all'>('all');
	let q = $state('');
	let showSearch = $state(false);

	const dayOf = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });

	// Tasks finished on an offline day are left out (imported tasks with the 1970 sentinel have no real day)
	const tops = $derived(store.live.filter((t) => t.parent_id == null && t.status === 'done' && t.completed_at
		&& (t.completed_at < '2000-01-01' || !offlineDays.has(dayOf(t.completed_at)))));
	onMount(() => void offlineDays.refresh());

	const filtered = $derived(
		tops.filter((t) => (tier === 'all' || t.tier === tier) && (!q.trim() || t.title.toLowerCase().includes(q.trim().toLowerCase())))
	);

	// Group by completion date (same day ordered by completion time, newest first)
	const groups = $derived.by(() => {
		const m = new Map<string, typeof filtered>();
		for (const t of [...filtered].sort((a, b) => (b.completed_at! > a.completed_at! ? 1 : -1))) {
			const d = dayOf(t.completed_at!);
			m.set(d, [...(m.get(d) ?? []), t]);
		}
		return [...m.entries()];
	});

	const subs = (id: string) => store.children(id).length;
	const weekday = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short' });
	const time = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Shanghai' });
	const today = $derived(new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }));
</script>

<div class="stack page">
	<header class="head">
		<h1 class="h1">Done</h1>
		<span class="label">{tops.length}</span>
		<span class="spacer"></span>
		<button class="icon-btn" aria-label="Search" onclick={() => (showSearch = !showSearch)}>
			<PixelIcon name="search" size={20} />
		</button>
	</header>

	<div class="filters">
		<button class="filter-chip" aria-pressed={tier === 'all'} onclick={() => (tier = 'all')}>All {tops.length}</button>
		{#each taxonomy.tiers as t (t.id)}
			<button class="filter-chip" aria-pressed={tier === t.id} onclick={() => (tier = t.id)}>{t.name} {tops.filter((x) => x.tier === t.id).length}</button>
		{/each}
		<button class="filter-chip" aria-pressed={tier === null} onclick={() => (tier = null as unknown as number)}>No tier</button>
	</div>

	{#if showSearch}
		<input class="search" placeholder="Search completed titles" bind:value={q} />
	{/if}

	{#if !groups.length}
		<div class="card empty"><div class="label">No matching completed tasks</div></div>
	{/if}

	{#each groups as [d, items] (d)}
		<section class="card">
			<div class="head">
				<span class="date">{d.slice(5).replace('-', ' / ')}</span>
				<span class="label">{weekday(d)}{d === today ? ' · Today' : ''}</span>
				<span class="spacer"></span>
				<span class="pill">{items.length}</span>
			</div>
			{#each items as t (t.id)}
				<button class="item" data-tier={t.tier ? 'on' : null} style:--tier-color={t.tier ? taxonomy.tierColor(t.tier) : null} onclick={() => openTask(t.id)}>
					<span class="tick">✓</span>
					{#if t.tier}<span class="pill tier">{taxonomy.tierName(t.tier)}</span>{/if}
					<span class="tt">{t.title}</span>
					{#if subs(t.id)}<span class="label subs">{subs(t.id)} subtasks</span>{/if}
					<span class="label at">{time(t.completed_at!)}</span>
				</button>
			{/each}
		</section>
	{/each}
</div>

<style>
	.head { display: flex; align-items: center; padding: 2px 2px 0; }
	.filters { display: flex; flex-wrap: wrap; gap: 6px; padding-bottom: 2px; }
	.search { height: 42px; --px: 1px; --frame: var(--line); border: var(--px) solid transparent; --fill: var(--card); background: var(--pxr); padding: 0 20px; font-size: 16px; outline: none; }
	.search:focus { --frame: var(--pink); }
	.head { display: flex; align-items: baseline; gap: 10px; padding-bottom: 10px; border-bottom: 1px solid var(--line); }
	.date { font-size: 18px; font-weight: 500; font-variant-numeric: tabular-nums; }
	.item { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 42px; padding: 4px 0; text-align: left; border-bottom: 1px solid var(--line); }
	.item:last-child { border-bottom: 0; }
	/* Tick + tier pill tinted by the task's tier color (same mix as TaskNode); untiered falls back to pink */
	.item[data-tier] { --tier-fill: color-mix(in srgb, var(--tier-color) 22%, var(--card)); --tier-accent: color-mix(in srgb, var(--tier-color) 55%, var(--card)); --tier-ink: color-mix(in srgb, var(--tier-color) 60%, var(--ink)); }
	.tick { width: 22px; height: 22px; background: var(--tier-accent, var(--pink)); color: var(--tier-ink, var(--on-pink)); display: grid; place-items: center; font-size: 13px; flex: none; }
	.tier { background: var(--tier-fill); color: var(--tier-ink); }
	.tt { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.subs, .at { flex: none; }
	.empty { text-align: center; padding: 32px 20px; }
</style>
