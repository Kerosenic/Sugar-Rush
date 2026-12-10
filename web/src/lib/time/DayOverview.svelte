<script lang="ts">
	import { clock, duration, entryColor, shiftDay, skipped, type Category, type Slot } from './client.ts';

	let { date, today, slots, categories, review, change }: {
		date: string; today: string; slots: Slot[] | null; categories: Category[]; review: boolean; change: (date: string) => void;
	} = $props();
	const dayFormat = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', timeZone: 'UTC' });
	const weekdayFormat = new Intl.DateTimeFormat('zh-CN', { weekday: 'short', timeZone: 'UTC' });
	const covered = $derived(slots?.reduce((sum, s) => sum + (s.entry && !skipped(s.entry) ? s.end - s.start : 0), 0) ?? 0);
	const passed = $derived(slots?.reduce((sum, s) => sum + (skipped(s.entry) ? s.end - s.start : 0), 0) ?? 0);
</script>

<section class="card overview" aria-label="Day overview">
	<div class="calendar">
		<label class="calendar-day" title="Choose the log date">
			<strong>{dayFormat.format(new Date(date))}</strong>
			<span>{weekdayFormat.format(new Date(date))}</span>
			<input type="date" aria-label="Log date" value={date} onchange={(e) => change(e.currentTarget.value)} />
		</label>
		<div class="calendar-controls">
			<button class="icon-btn" aria-label="Previous day" title="Previous day" onclick={() => change(shiftDay(date, -1))}>{@render arrow(false)}</button>
			{#if review}<button class="shortcut" onclick={() => change(shiftDay(today, -1))}>Yesterday</button>{/if}
			<button class="shortcut" class:today={today === date} onclick={() => change(today)}>Today</button>
			<button class="icon-btn" aria-label="Next day" title="Next day" onclick={() => change(shiftDay(date, 1))}>{@render arrow(true)}</button>
		</div>
	</div>
	<div class="overview-numbers">
		<div><span class="label">Logged</span><strong>{slots ? duration(covered) : '…'}</strong></div>
		<div><span class="label">Gaps</span><strong>{slots ? duration(1440 - covered - passed) : '…'}</strong></div>
	</div>
	<div class="daybar" role="img" aria-label={'24-hour timeline, logged ' + (slots ? duration(covered) : 'loading')}>
		{#each slots ?? [] as s (s.entry?.id ?? 'gap-'+s.start)}
			<i class:warning={s.entry?.category_id === 'stolen'} class:skip={skipped(s.entry)} style:flex-grow={s.end - s.start}
				style:background-color={s.entry ? entryColor(s.entry, categories) : 'transparent'}
				title={clock(s.start) + ' – ' + clock(s.end) + ' · ' + (s.entry?.title ?? 'Unfilled slot')}></i>
		{/each}
	</div>
	<div class="ruler" aria-hidden="true">{#each ['00:00', '06:00', '12:00', '18:00', '24:00'] as t}<span>{t}</span>{/each}</div>
	{#if passed}<p class="passed">Another {duration(passed)} skipped, not counted</p>{/if}
</section>

{#snippet arrow(right: boolean)}
	<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d={right ? 'm9 6 6 6-6 6' : 'm15 6-6 6 6 6'} /></svg>
{/snippet}

<style>
	.calendar, .calendar-day, .calendar-controls, .overview-numbers, .ruler { display: flex; align-items: center; }
	.calendar { justify-content: space-between; flex-wrap: wrap; gap: 0 6px; }
	.calendar-day { position: relative; gap: 8px; min-height: 44px; cursor: pointer; }
	.calendar-day strong { font-weight: 500; font-size: 18px; }
	.calendar-day span { color: var(--muted); font-size: 13px; }
	.calendar-day input { position: absolute; inset: 0; width: 100%; height: 100%; min-width: 0; opacity: 0; cursor: pointer; }
	.calendar-day input::-webkit-calendar-picker-indicator { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; cursor: pointer; }
	.calendar-day:focus-within { outline: 2px solid var(--ink); outline-offset: 2px; border-radius: var(--r-sm); }
	.calendar-controls { gap: 2px; }
	.calendar-controls button { min-width: 44px; height: 44px; }
	.shortcut { border-radius: 999px; font-size: 13px; }
	.today { color: var(--pink-ink); background: var(--pink-soft); }
	.overview-numbers { margin: 14px 0 12px; gap: 24px; }
	.overview-numbers div { display: grid; gap: 2px; }
	.overview-numbers div + div { padding-left: 24px; border-left: 1px solid var(--line); }
	.overview-numbers strong { font-size: 22px; font-weight: 500; line-height: 1.25; font-variant-numeric: tabular-nums; }
	.overview-numbers div + div strong { color: var(--muted); }
	.daybar { display: flex; height: 14px; overflow: hidden; border-radius: 999px; background: var(--soft); box-shadow: inset 0 0 0 1px var(--line); }
	.daybar i { flex-basis: 0; min-width: 0; transition: flex-grow .2s ease; }
	.skip { background-image: repeating-linear-gradient(135deg,transparent 0 3px,var(--hatch) 3px 4px); }
	.warning { background-image: repeating-linear-gradient(135deg,transparent 0 4px,var(--stripe) 4px 6px); }
	.passed { margin: 8px 0 0; font-size: 12px; color: var(--muted); }
	.ruler { justify-content: space-between; margin-top: 5px; font-size: 11px; font-variant-numeric: tabular-nums; color: var(--muted); }
	@media(max-width: 380px) {
		.calendar-day { gap: 4px; }
		.calendar:has(.calendar-controls > :nth-child(4)) .calendar-day span { display: none; }
		.calendar-controls { gap: 0; }
		.overview-numbers { gap: 12px; } .overview-numbers div + div { padding-left: 12px; }
		.overview-numbers strong { font-size: 18px; white-space: nowrap; }
	}
	@media(min-width: 900px) { .overview-numbers strong { font-size: 26px; } }
</style>
