<script lang="ts">
	// Compact stats strip for the selected tier (or all tiered time when None) with a Mon..Sun sparkline.
	// Tapping opens a sheet with every tier's today / week / total, plus time per tag (journal tag).
	import Sheet from '#lib/Sheet.svelte';
	import { fmtHMS, type FocusStats, type Totals } from './client.ts';

	let { stats, tierId, color }: { stats: FocusStats | null; tierId: number | null; color: string | null } = $props();
	let open = $state(false);
	const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

	const ZERO: Totals = { today_sec: 0, week_sec: 0, total_sec: 0, week_days: [0, 0, 0, 0, 0, 0, 0] };
	const totals = $derived.by((): Totals => {
		if (!stats) return ZERO;
		if (tierId !== null) return stats.tiers.find((t) => t.id === tierId) ?? ZERO;
		return stats.tiers.reduce((a, t) => ({
			today_sec: a.today_sec + t.today_sec, week_sec: a.week_sec + t.week_sec, total_sec: a.total_sec + t.total_sec,
			week_days: a.week_days.map((v, i) => v + t.week_days[i])
		}), ZERO);
	});
	const peak = $derived(Math.max(1, ...totals.week_days));
	const todayIndex = $derived(stats ? (new Date(stats.date + 'T00:00:00Z').getUTCDay() + 6) % 7 : -1);
	// Old timer-only tiers stay listed (greyed) while they hold time
	const rows = $derived([...(stats?.tiers ?? []).map((t) => ({ ...t, key: String(t.id), legacy: false })),
		...(stats?.legacy ?? []).map((t) => ({ ...t, key: 'legacy-' + t.id, legacy: true }))]);
	const crafts = $derived(stats?.crafts ?? []);
</script>

<button class="strip tap" data-testid="focus-stats" aria-label="Focus stats, open details" onclick={() => (open = true)}>
	<span class="nums">
		<span><small>Today</small>{fmtHMS(totals.today_sec)}</span>
		<span><small>Week</small>{fmtHMS(totals.week_sec)}</span>
		<span><small>Total</small>{fmtHMS(totals.total_sec)}</span>
	</span>
	<svg class="spark" viewBox="0 0 70 24" shape-rendering="crispEdges" aria-hidden="true" style:--bar={color ?? 'var(--muted)'}>
		{#each totals.week_days as v, i (i)}
			<rect x={i * 10 + 1} y={24 - Math.max(2, (v / peak) * 22)} width="7" height={Math.max(2, (v / peak) * 22)} rx="2" class:empty={v === 0} class:today={i === todayIndex}><title>{DAYS[i]} {fmtHMS(v)}</title></rect>
		{/each}
	</svg>
</button>

{#if open}
	<Sheet title="Focus time" close={() => (open = false)}>
		<table>
			<thead><tr><th>Tier</th><th>Today</th><th>Week</th><th>Total</th></tr></thead>
			<tbody>
				{#each rows as t (t.key)}
					<tr class:legacy={t.legacy} title={t.legacy ? 'Old timer tier' : undefined}>
						<td><i style:background={t.color}></i>{t.name}</td>
						<td>{fmtHMS(t.today_sec)}</td><td>{fmtHMS(t.week_sec)}</td><td>{fmtHMS(t.total_sec)}</td>
					</tr>
				{/each}
				{#if stats && stats.untiered.total_sec > 0}
					<tr><td><i></i>No tier</td><td>{fmtHMS(stats.untiered.today_sec)}</td><td>{fmtHMS(stats.untiered.week_sec)}</td><td>{fmtHMS(stats.untiered.total_sec)}</td></tr>
				{/if}
				{#if !rows.length && !(stats && stats.untiered.total_sec > 0)}
					<tr><td colspan="4" class="label">No tracked time yet.</td></tr>
				{/if}
			</tbody>
		</table>
		<table class="crafts" data-testid="craft-stats">
			<thead><tr><th>Tags</th><th>Today</th><th>Week</th><th>Total</th></tr></thead>
			<tbody>
				{#each crafts as c (c.id)}
					<tr><td>{c.name}</td><td>{fmtHMS(c.today_sec)}</td><td>{fmtHMS(c.week_sec)}</td><td>{fmtHMS(c.total_sec)}</td></tr>
				{:else}
					<tr><td colspan="4" class="label">Pick tags under the timer to track time per tag.</td></tr>
				{/each}
			</tbody>
		</table>
		<p class="label">Week runs Monday to Sunday. Breaks are not counted (they are still logged in the journal). Tags count all journal time with that tag. Runs shorter than a minute are not saved.</p>
	</Sheet>
{/if}

<style>
	.strip { display: flex; align-items: center; gap: 12px; width: 100%; padding: 10px 14px; --fill: var(--card); background: var(--pxr); --px: 1px; --frame: var(--line); border: var(--px) solid transparent; text-align: left; }
	.nums { flex: 1; min-width: 0; display: flex; gap: 14px; font-size: 15px; font-variant-numeric: tabular-nums; white-space: nowrap; }
	.nums span { display: grid; gap: 1px; min-width: 0; }
	small { font-size: 11px; color: var(--muted); }
	.spark { width: 70px; height: 24px; flex: none; }
	rect { fill: var(--bar); opacity: .55; }
	rect.today { opacity: 1; }
	rect.empty { fill: var(--line); opacity: 1; }
	table { width: 100%; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }
	th { text-align: right; font-weight: 400; font-size: 12px; color: var(--muted); padding: 0 0 8px 8px; }
	th:first-child, td:first-child { text-align: left; padding-left: 0; }
	td { text-align: right; padding: 8px 0 8px 8px; border-top: 1px solid var(--line); white-space: nowrap; }
	td:first-child { white-space: normal; overflow-wrap: anywhere; }
	td i { display: inline-block; width: 9px; height: 9px; clip-path: var(--notch1); margin-right: 8px; background: var(--line); vertical-align: 1px; }
	.legacy td { color: var(--muted); }
	.crafts { margin-top: 18px; }
	p { margin: 12px 0 0; font-size: 12px; }
	@media (max-width: 360px) { .strip { gap: 8px; padding: 10px 12px; } .nums { gap: 8px; font-size: 13px; } .spark { width: 50px; } }
</style>
