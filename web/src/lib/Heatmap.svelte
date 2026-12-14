<script lang="ts">
	// Daily completion heatmap: column count adapts to the container width (fills the row), with month and weekday ticks.
	// Every day (past, today and the rest of this week) is a button: clicking calls the day offline (grey) or back online
	import { onMount } from 'svelte';
	import { theme } from '#lib/theme.svelte.ts';
	import { heatColors, setHeatColor, resetHeatColors, HEAT_LEVELS } from '#lib/heatColors.svelte.ts';

	let { heat, today, offline = new Set(), ontoggle }: {
		heat: Record<string, number>;
		today: string;
		offline?: ReadonlySet<string>;
		ontoggle?: (day: string) => void;
	} = $props();

	const GAP = 4;
	const LABEL_W = 22;
	let box: HTMLDivElement;
	let weeks = $state(18);
	let cell = $state(14);

	// Target cell around 15px: derive the column count from the available width, at least 12 weeks and at most 53 (one year)
	onMount(() => {
		const ro = new ResizeObserver(([e]) => {
			const w = (e?.contentRect.width ?? 0) - LABEL_W;
			if (w <= 0) return;
			const n = Math.max(12, Math.min(53, Math.round((w + GAP) / (15 + GAP))));
			weeks = n;
			cell = (w - (n - 1) * GAP) / n;
		});
		ro.observe(box);
		return () => ro.disconnect();
	});

	const addDays = (d: Date, n: number) => {
		const x = new Date(d);
		x.setUTCDate(x.getUTCDate() + n);
		return x;
	};

	// Grid: columns = weeks (starting Monday), rows = Monday..Sunday
	const grid = $derived.by(() => {
		const end = new Date(today + 'T00:00:00Z');
		const dow = (end.getUTCDay() + 6) % 7;
		end.setUTCDate(end.getUTCDate() + (6 - dow)); // Sunday of this week
		const cols: { d: string; n: number }[][] = [];
		for (let w = weeks - 1; w >= 0; w--) {
			const col: { d: string; n: number }[] = [];
			for (let i = 0; i < 7; i++) {
				const d = addDays(end, -w * 7 - (6 - i));
				const iso = d.toISOString().slice(0, 10);
				col.push({ d: iso, n: iso > today ? -1 : (heat[iso] ?? 0) });
			}
			cols.push(col);
		}
		return cols;
	});

	// Month ticks: label a column when it contains the 1st and the month differs from the previous column, skip when too crowded
	const months = $derived.by(() => {
		const out: { left: number; text: string }[] = [];
		let last = '';
		grid.forEach((col, i) => {
			const first = col.find((c) => c.n >= 0)?.d ?? col[0].d;
			const m = first.slice(0, 7);
			if (m !== last) {
				last = m;
				const left = i * (cell + GAP);
				const prev = out[out.length - 1];
				// Do not draw a tick too close to the previous one (avoids overlapping text)
				if (!prev || left - prev.left > 30) out.push({ left, text: new Intl.DateTimeFormat('en', { month: 'short' }).format(new Date(first + 'T00:00:00Z')) });
			}
		});
		return out;
	});

	// Level per day: 0 | 1-2 | 3-5 | 6-8 | 9+
	const level = (n: number) => (n === 0 ? 0 : n <= 2 ? 1 : n <= 5 ? 2 : n <= 8 ? 3 : 4);
	const shade = (n: number) => (n < 0 ? 'transparent' : `var(--heat-${level(n)})`);
	const fmtDay = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
	const tip = (c: { d: string; n: number }) =>
		offline.has(c.d) ? `${fmtDay(c.d)}: offline. Click to bring it back online`
		: `${fmtDay(c.d)}: ${c.n >= 0 ? `${c.n} done` : 'upcoming'}. Click to call it offline`;
	const LEGEND = [0, 1, 3, 6, 9];
	const LEVEL_TEXT = ['0 done', '1-2 done', '3-5 done', '6-8 done', '9+ done'];

	// Custom colors for the current theme override the app.css defaults, scoped to this heatmap
	const custom = $derived(heatColors[theme.dark ? 'dark' : 'light']);
	const vars = $derived(Object.entries(custom).map(([i, c]) => `--heat-${i}:${c}`).join(';'));
	// Defaults read from :root (not this box, which carries the overrides), so the color picker opens on the shown color
	const defaults = $derived.by(() => {
		void theme.dark;
		if (typeof document === 'undefined') return [] as string[];
		const cs = getComputedStyle(document.documentElement);
		return Array.from({ length: HEAT_LEVELS }, (_, i) => cs.getPropertyValue(`--heat-${i}`).trim());
	});
	const pickerValue = (i: number) => custom[i] ?? defaults[i] ?? '#000000';
	const WD = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
	const total = $derived(Object.values(heat).reduce((a, b) => a + b, 0));
	const shownOffline = $derived(grid.flat().filter((c) => offline.has(c.d)).length);
</script>

<div class="heat" bind:this={box} style={vars}>
	<div class="months" style="height:18px">
		{#each months as m}<span class="m" style="left:{LABEL_W + m.left}px">{m.text}</span>{/each}
	</div>
	<div class="rows">
		<div class="wday" style="width:{LABEL_W}px">
			{#each WD as w, i}
				<span style="height:{cell}px;line-height:{cell}px">{i % 2 === 0 ? w : ''}</span>
			{/each}
		</div>
		<div class="cols">
			{#each grid as col, ci}
				<div class="col">
					{#each col as c}
						<button type="button" class="day" class:future={c.n < 0} class:off={offline.has(c.d)} data-day={c.d}
							style="background:{offline.has(c.d) ? 'var(--heat-off)' : shade(c.n)};height:{cell}px;width:{cell}px"
							title={tip(c)} aria-label={tip(c)} aria-pressed={offline.has(c.d)} onclick={() => ontoggle?.(c.d)}></button>
					{/each}
				</div>
			{/each}
		</div>
	</div>
	<div class="foot">
		<span class="label">Last {weeks} weeks: {total} done{shownOffline ? ` · ${shownOffline} offline` : ''}</span>
		<span class="spacer"></span>
		{#if Object.keys(custom).length}
			<button type="button" class="reset label" onclick={() => resetHeatColors(theme.dark)}>Reset colors</button>
		{/if}
		<span class="label scale">Less
			{#each LEGEND as n, i}
				<label class="swatch" title="Change color for {LEVEL_TEXT[i]}">
					<i style="background:{shade(n)}"></i>
					<input type="color" value={pickerValue(i)} aria-label="Heatmap color for {LEVEL_TEXT[i]}"
						oninput={(e) => setHeatColor(theme.dark, i, e.currentTarget.value)} />
				</label>
			{/each}
			More</span>
		<span class="label scale" title="Click a day to call it offline: it is left out of the jar, logs and stats. Click again to bring it back"><i style="background:var(--heat-off)"></i>Offline</span>
	</div>
</div>

<style>
	.heat { display: flex; flex-direction: column; gap: 2px; }
	.months { position: relative; }
	.m { position: absolute; top: 0; font-size: 11px; color: var(--muted); white-space: nowrap; }
	.rows { display: flex; gap: 0; }
	.wday { display: flex; flex-direction: column; gap: 4px; flex: none; }
	.wday span { font-size: 10px; color: var(--muted); }
	.cols { display: flex; gap: 4px; flex: 1; min-width: 0; }
	.col { display: flex; flex-direction: column; gap: 4px; }
	.day { border-radius: 0; display: block; padding: 0; border: 0; cursor: pointer; }
	.day:hover, .day:focus-visible { outline: 1.5px solid var(--muted); outline-offset: 1px; }
	/* Days still to come this week: a faint outline so they can be called offline ahead of time */
	.day.future { box-shadow: inset 0 0 0 1px var(--line); }
	.heat { --heat-off: color-mix(in srgb, var(--muted) 60%, var(--card)); }
	.foot { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
	.scale { display: inline-flex; align-items: center; gap: 3px; }
	.scale i { width: 10px; height: 10px; border-radius: 0; display: inline-block; }
	.swatch { position: relative; display: inline-flex; cursor: pointer; border-radius: 0; }
	.swatch:hover i, .swatch:focus-within i { outline: 1.5px solid var(--muted); outline-offset: 1px; }
	/* Native picker stays in the tree for keyboard and screen readers, but is invisible; the swatch is the target */
	.swatch input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; border: 0; padding: 0; cursor: pointer; }
	.reset { background: none; border: 0; padding: 0; cursor: pointer; text-decoration: underline; }
</style>
