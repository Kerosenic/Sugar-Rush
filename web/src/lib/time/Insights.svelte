<script lang="ts">
	// Review summary for a day or a range: headline numbers, time split, day rows, time per day,
	// hour profile, happiness × meaning grid, activities and tags. Range charts share one "Color by" key.
	import { clock, duration, NO_BUCKET_COLOR, SKIPPED, type Block, type Category, type Summary } from './client.ts';

	type ColorKey = 'bucket' | 'category';
	let { stats, categories, open }: {
		stats: Summary; categories: Category[];
		/** Opens a day's review, and that entry's review sheet when an entry is given */
		open?: (date: string, entry?: { id: string; start_min: number }) => void;
	} = $props();

	const COLOR_PREF = 'candy-insights-color', GROUP_PREF = 'candy-insights-group';
	const pref = <T extends string>(key: string, values: T[]) => {
		try { const v = localStorage.getItem(key); return values.find((x) => x === v) ?? values[0]; } catch { return values[0]; }
	};
	const save = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* Storage is optional */ } };
	let colorBy = $state<ColorKey>(pref(COLOR_PREF, ['bucket', 'category']));
	let groupBy = $state<'title' | 'category'>(pref(GROUP_PREF, ['title', 'category']));
	let allDays = $state(false), allActivities = $state(false);
	let picked = $state<string | null>(null);

	const DAY_ROWS = 31, ACTIVITY_ROWS = 10, FEW = 3;
	const UNKNOWN = '#9CA3AF';
	const catById = $derived(new Map(categories.map((c) => [c.id, c])));
	const bucketById = $derived(new Map(stats.buckets.map((b) => [b.id, b])));
	const range = $derived(stats.daily.length > 1);
	const activeDays = $derived(stats.daily.filter((d) => !d.off).length);
	const offDays = $derived(stats.daily.length - activeDays);

	// ---- Formatting
	const score = (n: number | null) => n === null ? '–' : n.toFixed(1);
	const share = (part: number, whole: number) => whole ? Math.round(100 * part / whole) : 0;
	const dayLabel = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
	const fmtDay = (date: string) => dayLabel.format(new Date(date)).replace(',', '');
	const entries = (n: number) => n + (n === 1 ? ' entry' : ' entries');
	/** Whole percentages that add up to 100 (largest remainder) */
	function percents(values: number[]) {
		const total = values.reduce((a, b) => a + b, 0);
		if (!total) return values.map(() => 0);
		const raw = values.map((v) => 100 * v / total);
		const out = raw.map(Math.floor);
		let left = 100 - out.reduce((a, b) => a + b, 0);
		for (const [, i] of raw.map((r, i) => [r - out[i], i]).sort((a, b) => b[0] - a[0])) if (left-- > 0) out[i]++;
		return out;
	}

	// ---- Color key: every range chart colors by bucket or by category, in the split's order
	const keyColor = (key: string) => colorBy === 'bucket'
		? (key ? bucketById.get(key)?.color ?? NO_BUCKET_COLOR : NO_BUCKET_COLOR)
		: catById.get(key)?.color ?? UNKNOWN;
	const keyName = (key: string) => colorBy === 'bucket'
		? (key ? bucketById.get(key)?.name ?? 'No bucket' : 'No bucket')
		: catById.get(key)?.name ?? 'Unknown category';
	const blockKey = (b: Block) => colorBy === 'bucket' ? b.bucket : b.category_id;
	const series = $derived.by(() => {
		const rows = colorBy === 'bucket'
			? [...stats.buckets.map((b) => ({ id: b.id, minutes: b.minutes })), { id: '', minutes: stats.unbucketed_min }]
			: stats.categories.map((c) => ({ id: c.id, minutes: c.minutes }));
		const shown = rows.filter((r) => r.minutes > 0);
		const pct = percents(shown.map((r) => r.minutes));
		return shown.map((r, i) => ({ ...r, name: keyName(r.id), color: keyColor(r.id), pct: pct[i] }));
	});
	const order = $derived(new Map(series.map((s, i) => [s.id, i])));
	/** Minutes per color key, in split order (first = bottom of a stacked column) */
	const stack = (minutes: Record<string, number>) => Object.entries(minutes).filter(([, m]) => m > 0)
		.sort((a, b) => (order.get(a[0]) ?? 99) - (order.get(b[0]) ?? 99)).map(([id, m]) => ({ id, minutes: m, color: keyColor(id), name: keyName(id) }));
	function setColorBy(key: ColorKey) { colorBy = key; save(COLOR_PREF, key); }

	// ---- Headline numbers
	const tracked = $derived(activeDays * 1440);
	const unlogged = $derived(Math.max(0, tracked - stats.total_min - stats.skipped_min));

	// ---- Days (newest first) and time per day (oldest first)
	const newestFirst = $derived(stats.daily.toReversed());
	const dayRows = $derived(allDays ? newestFirst : newestFirst.slice(0, DAY_ROWS));
	const logged = (blocks: Block[]) => blocks.reduce((sum, b) => sum + (b.category_id === SKIPPED ? 0 : b.duration_min), 0);
	const perDay = $derived(stats.daily.map((d) => {
		const minutes: Record<string, number> = {};
		for (const b of d.blocks) if (b.category_id !== SKIPPED) minutes[blockKey(b)] = (minutes[blockKey(b)] ?? 0) + b.duration_min;
		return { ...d, total: logged(d.blocks), parts: stack(minutes) };
	}));
	const busiest = $derived(perDay.reduce((best, d) => d.total > best.total ? d : best, perDay[0]));

	// ---- Hour of day: share of each clock hour that was logged (over days not marked offline)
	const hours = $derived(stats.hours.map((h, i) => ({
		...h, hour: i, parts: stack(colorBy === 'bucket' ? h.buckets : h.categories),
		share: activeDays ? h.minutes / (activeDays * 60) : 0
	})));
	const happyPath = $derived(hours.reduce((path, h, i) => {
		if (h.happiness === null) return path;
		const gap = i === 0 || hours[i - 1].happiness === null;
		return path + (gap ? 'M' : 'L') + (i + .5) + ' ' + (10 - h.happiness) + ' ';
	}, ''));

	// ---- Happiness × meaning grid: one cell per score pair, shaded by time spent
	const cells = $derived(new Map(stats.grid.map((c) => [c.happiness + '/' + c.meaning, c])));
	const most = $derived(Math.max(1, ...stats.grid.map((c) => c.minutes)));
	const cell = $derived(picked ? cells.get(picked) : undefined);
	const quadrant = (high: boolean, meaningful: boolean) => stats.grid
		.filter((c) => (c.happiness >= 6) === high && (c.meaning >= 6) === meaningful).reduce((sum, c) => sum + c.minutes, 0);
	const shade = (minutes: number) => `color-mix(in oklab, var(--pink-ink) ${Math.round(18 + 82 * minutes / most)}%, var(--card))`;
	const scale = [1, 10];

	// ---- Activities: by title or by category
	const activities = $derived(groupBy === 'title'
		? stats.activities.map((a) => ({ ...a, key: a.title.toLowerCase(), name: a.title, color: catById.get(a.category_id)?.color ?? UNKNOWN }))
		: stats.categories.map((c) => ({ ...c, key: c.id, name: catById.get(c.id)?.name ?? 'Unknown category', color: catById.get(c.id)?.color ?? UNKNOWN })));
	const activityRows = $derived(allActivities ? activities : activities.slice(0, ACTIVITY_ROWS));
	function setGroupBy(key: 'title' | 'category') { groupBy = key; allActivities = false; save(GROUP_PREF, key); }
</script>

<section class="card insights" aria-label="Review summary">
	<div class="tiles">
		<div><small>Logged</small><strong>{duration(stats.total_min)}</strong>
			<small>{share(stats.total_min, tracked)}% of {activeDays === 1 ? 'the day' : activeDays + ' days'}{range && activeDays ? ' · ' + duration(Math.round(stats.total_min / activeDays)) + '/day' : ''}</small></div>
		<div><small>Not logged</small><strong>{duration(unlogged)}</strong>
			<small>{stats.skipped_min ? duration(stats.skipped_min) + ' skipped' : 'gaps in the timeline'}</small></div>
		<div><small>Happiness</small><strong aria-label={stats.happiness === null ? 'No happiness scores' : 'Happiness ' + score(stats.happiness) + ' out of 10'}>{score(stats.happiness)}<span>/10</span></strong>
			<small>{stats.rated_min ? 'rated ' + share(stats.rated_min, stats.total_min) + '% of logged time' : 'nothing rated yet'}</small></div>
		<div><small>Meaning</small><strong aria-label={stats.meaning === null ? 'No meaning scores' : 'Meaning ' + score(stats.meaning) + ' out of 10'}>{score(stats.meaning)}<span>/10</span></strong>
			<small>weighted by time</small></div>
	</div>
	{#if offDays}<p class="muted note">{offDays} offline {offDays === 1 ? 'day is' : 'days are'} not counted.</p>{/if}

	{#if !stats.total_min}
		<p class="muted">No time logged yet.</p>
	{:else}
		<div class="head">
			<h3>Time by {colorBy}</h3>
			<div class="seg small" role="group" aria-label="Color by">
				<button aria-pressed={colorBy === 'bucket'} onclick={() => setColorBy('bucket')}>Bucket</button>
				<button aria-pressed={colorBy === 'category'} onclick={() => setColorBy('category')}>Category</button>
			</div>
		</div>
		<div class="spectrum" role="img" aria-label={'Time by ' + colorBy + ': ' + series.map((s) => s.name + ' ' + s.pct + '%').join(', ')}>
			{#each series as s (s.id)}<i style:flex-grow={s.minutes} style:background={s.color} title={s.name + ' · ' + duration(s.minutes) + ' · ' + s.pct + '%'}></i>{/each}
		</div>
		<div class="split" role="list" aria-label={colorBy === 'bucket' ? 'Time buckets' : 'Time categories'}>
			{#each series as s (s.id)}<div class="split-row" role="listitem"><span><b style:background={s.color}></b>{s.name}</span><small>{s.pct}%</small><strong>{duration(s.minutes)}</strong></div>{/each}
		</div>
		{#if colorBy === 'bucket' && stats.unbucketed_min && !stats.buckets.some((b) => b.minutes)}<p class="muted">Pick a time bucket when reviewing an entry.</p>{/if}

		{#if range}
			<h3>Days</h3>
			<ol class="days" aria-label="Days">
				{#each dayRows as d (d.date)}
					{@const total = logged(d.blocks)}
					<li>
						<button class="day" aria-label={fmtDay(d.date) + ': ' + (d.off ? 'offline day' : duration(total) + ' logged') + '. Open the day review'} onclick={() => open?.(d.date)}>
							<span class="day-name">{fmtDay(d.date)}</span>
							<span class="track" class:off={d.off}>
								{#each d.blocks as b (b.id)}
									<i class:skip={b.category_id === SKIPPED} style:left={100 * b.start_min / 1440 + '%'} style:width={100 * b.duration_min / 1440 + '%'}
										style:background-color={b.category_id === SKIPPED ? null : keyColor(blockKey(b))} title={clock(b.start_min) + ' ' + b.title + ' · ' + duration(b.duration_min)}></i>
								{/each}
							</span>
							<span class="day-total">{d.off ? 'offline' : total ? duration(total) : '–'}</span>
						</button>
					</li>
				{/each}
			</ol>
			<div class="ruler day-ruler" aria-hidden="true"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
			{#if stats.daily.length > DAY_ROWS}
				<button class="btn ghost sm more" onclick={() => allDays = !allDays}>{allDays ? 'Show the latest ' + DAY_ROWS + ' days' : 'Show all ' + stats.daily.length + ' days'}</button>
			{/if}

			<h3>Time per day</h3>
			<div class="columns per-day" role="img" aria-label={'Logged time per day; most on ' + fmtDay(busiest.date) + ' with ' + duration(busiest.total)}>
				<span class="y top">24h</span><span class="y mid">12h</span>
				{#each perDay as d (d.date)}
					<div class="col" title={fmtDay(d.date) + ' · ' + (d.off ? 'offline' : duration(d.total)) + (d.parts.length ? '\n' + d.parts.map((p) => p.name + ' ' + duration(p.minutes)).join('\n') : '')}>
						{#each d.parts as p (p.id)}<i style:height={100 * p.minutes / 1440 + '%'} style:background={p.color}></i>{/each}
					</div>
				{/each}
			</div>
			<div class="ruler" aria-hidden="true"><span>{fmtDay(stats.daily[0].date)}</span><span>{fmtDay(stats.daily.at(-1)!.date)}</span></div>

			<h3>Time of day</h3>
			<p class="muted note">How much of each hour was logged, and how happy it felt on average.</p>
			<div class="columns hours" role="img" aria-label={'Share of each hour logged, by ' + colorBy}>
				<span class="y top">100%</span><span class="y mid">50%</span>
				{#each hours as h (h.hour)}
					<div class="col" title={clock(h.hour * 60) + '–' + clock(h.hour * 60 + 60) + ' · ' + share(h.share, 1) + '% logged' + (h.parts.length ? '\n' + h.parts.map((p) => p.name + ' ' + duration(p.minutes)).join('\n') : '')}>
						{#each h.parts as p (p.id)}<i style:height={100 * p.minutes / Math.max(1, activeDays * 60) + '%'} style:background={p.color}></i>{/each}
					</div>
				{/each}
			</div>
			<div class="happy" role="img" aria-label={'Average happiness by hour: ' + (hours.filter((h) => h.happiness !== null).map((h) => clock(h.hour * 60) + ' ' + score(h.happiness)).join(', ') || 'no scores')}>
				<span class="y top">10</span><span class="y bottom">1</span>
				<svg viewBox="0 0 24 9" preserveAspectRatio="none" aria-hidden="true"><path d={happyPath} vector-effect="non-scaling-stroke"/></svg>
				{#each hours as h (h.hour)}
					{#if h.happiness !== null}<i style:left={100 * (h.hour + .5) / 24 + '%'} style:bottom={100 * (h.happiness - 1) / 9 + '%'} title={clock(h.hour * 60) + ' · happiness ' + score(h.happiness)}></i>{/if}
				{/each}
			</div>
			<div class="ruler" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
		{/if}

		<h3>Happiness × Meaning</h3>
		{#if stats.grid.length}
			<p class="muted note">Time spent at each score pair: darker means more time. Pick a square to see its entries.</p>
			<div class="quadrants top" aria-hidden="true"><span>Fun · {duration(quadrant(true, false))}</span><span>Fulfilling · {duration(quadrant(true, true))}</span></div>
			<div class="plot">
				<span class="axis-y">Happiness</span>
				<div class="grid" role="group" aria-label="Happiness from 10 at the top to 1 at the bottom, meaning from 1 on the left to 10 on the right">
					{#each { length: 10 } as _, row}
						{#each { length: 10 } as _, col}
							{@const key = (10 - row) + '/' + (col + 1)}
							{@const c = cells.get(key)}
							{#if c}
								<button style:background={shade(c.minutes)} aria-pressed={picked === key} onclick={() => picked = picked === key ? null : key}
									aria-label={'Happiness ' + c.happiness + ', meaning ' + c.meaning + ': ' + duration(c.minutes) + ', ' + entries(c.count)}
									title={'Happiness ' + c.happiness + ' · meaning ' + c.meaning + '\n' + duration(c.minutes) + ' · ' + entries(c.count)}></button>
							{:else}<span></span>{/if}
						{/each}
					{/each}
				</div>
			</div>
			<div class="ruler grid-ruler" aria-hidden="true"><span>1</span><span>Meaning</span><span>10</span></div>
			<div class="quadrants" aria-hidden="true"><span>Drain · {duration(quadrant(false, false))}</span><span>Meaningful grind · {duration(quadrant(false, true))}</span></div>
			<div class="legend" aria-hidden="true"><small>Less time</small>{#each [0, .33, .66, 1] as f}<i style:background={shade(f * most)}></i>{/each}<small>More</small></div>
			{#if cell}
				<div class="cell-list" aria-live="polite">
					<h4>Happiness {cell.happiness} · meaning {cell.meaning} <small>{duration(cell.minutes)} · {entries(cell.count)}</small></h4>
					{#each cell.entries as e (e.id)}
						<button class="rank" onclick={() => open?.(e.date, e)}><span>{e.title}</span><small>{fmtDay(e.date)} {clock(e.start_min)} · {duration(e.duration_min)}</small></button>
					{/each}
					{#if cell.count > cell.entries.length}<p class="muted note">Showing the newest {cell.entries.length}.</p>{/if}
				</div>
			{/if}
		{:else}<p class="muted">Rate happiness and meaning in review and your time shows up here.</p>{/if}

		<div class="head">
			<h3>Activities</h3>
			<div class="seg small" role="group" aria-label="Group activities by">
				<button aria-pressed={groupBy === 'title'} onclick={() => setGroupBy('title')}>Title</button>
				<button aria-pressed={groupBy === 'category'} onclick={() => setGroupBy('category')}>Category</button>
			</div>
		</div>
		<table class="activities">
			<thead><tr><th scope="col">{groupBy === 'title' ? 'Activity' : 'Category'}</th><th scope="col">Time</th><th scope="col"><abbr title="Average happiness">Happy</abbr></th><th scope="col"><abbr title="Average meaning">Mean.</abbr></th><th scope="col"><abbr title="Entries">#</abbr></th></tr></thead>
			<tbody>
				{#each activityRows as a (a.key)}
					<tr>
						<th scope="row"><b style:background={a.color}></b>{a.name}</th>
						<td>{duration(a.minutes)}</td>
						<td class:few={a.rated < FEW}>{score(a.happiness)}</td>
						<td class:few={a.rated < FEW}>{score(a.meaning)}</td>
						<td>{a.count}</td>
					</tr>
				{/each}
			</tbody>
		</table>
		<p class="muted note">Scores are averages weighted by time; faded ones rest on fewer than {FEW} rated entries.
			{#if groupBy === 'title' && stats.activity_count > stats.activities.length}Top {stats.activities.length} of {stats.activity_count} activities.{/if}</p>
		{#if activities.length > ACTIVITY_ROWS}
			<button class="btn ghost sm more" onclick={() => allActivities = !allActivities}>{allActivities ? 'Show fewer' : 'Show all ' + activities.length}</button>
		{/if}

		{#if stats.tags.length}
			<h3>Tags</h3>
			{#each stats.tags as tag (tag.id)}
				<a class="rank tag" href={'/logs?tag=' + encodeURIComponent(tag.id)}>
					<span>{tag.name}</span>
					<small>{duration(tag.minutes)} · {entries(tag.count)}<span class:few={tag.rated < FEW}> · happiness {score(tag.happiness)} · meaning {score(tag.meaning)}</span></small>
				</a>
			{/each}
		{/if}
	{/if}
</section>

<style>
	h3 { font-size: 16px; font-weight: 500; margin: 22px 0 8px; }
	h4 { font-size: 14px; font-weight: 500; margin: 0 0 4px; }
	small, .muted { color: var(--muted); font-size: 13px; }
	.note { margin: -2px 0 8px; font-size: 12px; }
	p { margin: 4px 0 0; font-size: 14px; overflow-wrap: anywhere; }
	.few { opacity: .45; }

	.tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0; }
	.tiles > div { display: grid; align-content: start; gap: 2px; padding: 0 12px; min-width: 0; }
	.tiles > div:first-child { padding-left: 0; }
	.tiles > div + div { border-left: 1px solid var(--line); }
	.tiles strong { font-size: 22px; font-weight: 500; line-height: 1.25; font-variant-numeric: tabular-nums; white-space: nowrap; }
	.tiles strong span { font-size: 13px; color: var(--muted); }
	.tiles small { font-size: 12px; overflow-wrap: anywhere; }
	@media (max-width: 560px) {
		.tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: 12px; }
		.tiles > div:nth-child(3) { padding-left: 0; border-left: 0; }
	}

	.head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px 8px; margin: 22px 0 8px; }
	.head h3 { margin: 0; }
	.seg.small button { min-height: 32px; padding: 2px 10px; font-size: 13px; }

	.spectrum { height: 12px; display: flex; gap: 2px; background: var(--card); }
	.spectrum i { flex-basis: 0; min-width: 2px; }
	.split { display: grid; gap: 6px; margin-top: 10px; }
	.split-row { display: grid; grid-template-columns: minmax(0, 1fr) auto 4.5em; gap: 8px; align-items: baseline; font-size: 14px; overflow-wrap: anywhere; }
	.split-row b, .activities b { display: inline-block; width: 8px; height: 8px; flex: none; clip-path: var(--notch1); margin-right: 6px; }
	.split-row small, .split-row strong { font-variant-numeric: tabular-nums; text-align: right; }
	.split-row strong { font-weight: 500; }

	.days { list-style: none; margin: 0; padding: 0; display: grid; }
	.day { width: 100%; display: grid; grid-template-columns: 6.6em minmax(0, 1fr) 3.8em; align-items: center; gap: 8px; min-height: 32px; padding: 3px 0; font-size: 12px; text-align: left; font-variant-numeric: tabular-nums; }
	.day-name { color: var(--muted); white-space: nowrap; }
	.day-total { text-align: right; white-space: nowrap; }
	.track { position: relative; height: 14px; background: var(--soft); overflow: hidden; }
	.track i { position: absolute; top: 0; bottom: 0; box-shadow: 1px 0 0 var(--card); }
	.track .skip { background-image: repeating-linear-gradient(135deg, transparent 0 3px, var(--hatch) 3px 4px); }
	.track.off { background: repeating-linear-gradient(135deg, var(--soft) 0 3px, var(--hatch) 3px 4px); }
	@media (hover: hover) { .day:hover .day-name { color: var(--ink); text-decoration: underline; } .day:hover .track { outline: 1px solid var(--ink); } }
	.day-ruler { margin-left: calc(6.6em * 12 / 11 + 8px); margin-right: calc(3.8em * 12 / 11 + 8px); }
	.ruler { display: flex; justify-content: space-between; margin-top: 4px; font-size: 11px; color: var(--muted); font-variant-numeric: tabular-nums; }
	.more { margin-top: 8px; }

	.columns { position: relative; display: flex; align-items: stretch; gap: 1px; height: 120px; padding-left: 34px; background:
		linear-gradient(var(--line), var(--line)) 34px 0 / 100% 1px no-repeat,
		linear-gradient(var(--line), var(--line)) 34px 50% / 100% 1px no-repeat,
		linear-gradient(var(--line), var(--line)) 34px 100% / 100% 1px no-repeat; }
	.columns.hours { gap: 2px; height: 100px; }
	.col { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column-reverse; gap: 1px; }
	.col i { display: block; flex: none; }
	@media (hover: hover) { .col:hover { background: var(--soft); } }
	.y { position: absolute; left: 0; width: 30px; font-size: 11px; color: var(--muted); text-align: right; transform: translateY(-50%); font-variant-numeric: tabular-nums; }
	.y.top { top: 0; } .y.mid { top: 50%; } .y.bottom { top: 100%; }
	.columns + .ruler, .happy + .ruler { padding-left: 34px; }
	.happy { position: relative; height: 64px; margin: 10px 0 0 34px; background:
		linear-gradient(var(--line), var(--line)) 0 0 / 100% 1px no-repeat,
		linear-gradient(var(--line), var(--line)) 0 100% / 100% 1px no-repeat; }
	.happy .y { left: -34px; }
	.happy svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
	.happy path { fill: none; stroke: var(--pink-ink); stroke-width: 2; }
	.happy i { position: absolute; width: 8px; height: 8px; background: var(--pink-ink); box-shadow: 0 0 0 2px var(--card); transform: translate(-50%, 50%); }

	.plot { display: grid; grid-template-columns: 18px minmax(0, 320px); gap: 6px; }
	.axis-y { writing-mode: vertical-rl; transform: rotate(180deg); text-align: center; font-size: 12px; color: var(--muted); }
	.grid { position: relative; display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 2px; aspect-ratio: 1; }
	.grid > * { min-width: 0; min-height: 0; background: var(--soft); }
	.grid button { cursor: pointer; }
	.grid button[aria-pressed=true] { outline: 2px solid var(--ink); outline-offset: 1px; z-index: 2; }
	.grid::before, .grid::after { content: ''; position: absolute; z-index: 1; background: var(--muted); opacity: .5; pointer-events: none; }
	.grid::before { left: calc(50% - 1px); top: 0; bottom: 0; width: 2px; }
	.grid::after { top: calc(50% - 1px); left: 0; right: 0; height: 2px; }
	.quadrants, .grid-ruler { display: flex; justify-content: space-between; gap: 8px; max-width: 344px; padding-left: 24px; box-sizing: border-box; font-size: 12px; color: var(--muted); }
	.quadrants { margin: 4px 0; } .quadrants span:last-child { text-align: right; }
	.legend { display: flex; align-items: center; gap: 2px; margin-top: 6px; }
	.legend i { width: 14px; height: 10px; } .legend small { font-size: 11px; margin: 0 4px; }
	.cell-list { margin-top: 12px; padding: 10px 12px; --fill: var(--soft); --frame: var(--line); --px: 1px; background: var(--pxr); border: var(--px) solid transparent; }
	.cell-list h4 small { font-weight: 400; font-size: 12px; margin-left: 4px; }

	.activities { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 13px; font-variant-numeric: tabular-nums; }
	.activities th, .activities td { padding: 6px 0 6px 6px; text-align: right; border-bottom: 1px solid var(--line); }
	.activities thead th { font-size: 11px; font-weight: 500; color: var(--muted); }
	.activities th:first-child { text-align: left; padding-left: 0; }
	.activities tbody th { font-weight: 400; overflow-wrap: anywhere; }
	.activities thead th:nth-child(2) { width: 4.6em; }
	.activities thead th:nth-child(3), .activities thead th:nth-child(4) { width: 3.2em; }
	.activities thead th:nth-child(5) { width: 2.2em; }
	abbr { text-decoration: none; }

	.rank { width: 100%; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 4px 8px; border-bottom: 1px solid var(--line); padding: 8px 0; font-size: 14px; text-align: left; overflow-wrap: anywhere; }
	.rank:last-child { border: 0; }
	.rank small { font-variant-numeric: tabular-nums; }
	.tag { color: inherit; text-decoration: none; min-height: 44px; box-sizing: border-box; }
	@media (max-width: 480px) { .rank { grid-template-columns: minmax(0, 1fr); } }
	@media (hover: hover) { .tag:hover > span, .cell-list .rank:hover > span { text-decoration: underline; } }
</style>
