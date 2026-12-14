<script lang="ts">
	import { onMount } from 'svelte';
	import { errorText } from '#lib/api.ts';
	import { time, clock, minute, WEEKDAYS, WEEKDAY_NAMES, type Config, type SleepWindow } from './client.ts';
	import { cachedConfig, loadConfig } from './cache.ts';
	let { loadInitialConfig }: { loadInitialConfig: typeof loadConfig } = $props();
	const NONE: (SleepWindow | null)[] = WEEKDAYS.map(() => null);
	let ready=$state(false), busy=$state(false), error=$state(''), msg=$state('');
	let unit=$state(10), bedtime=$state('22:30'), wake=$state('08:00');
	let sleep=$state<(SleepWindow | null)[]>([...NONE]);
	let ticked=$state<boolean[]>(WEEKDAYS.map(() => false));
	const sameWindow = (a: SleepWindow | null, b: SleepWindow | null) => a?.start === b?.start && a?.end === b?.end;
	/** Days sharing the same sleep window, in weekday order of their first day */
	const groups = $derived.by(() => {
		const list: { days: number[]; window: SleepWindow | null }[] = [];
		sleep.forEach((window, day) => {
			const group = list.find((g) => sameWindow(g.window, window));
			if (group) group.days.push(day); else list.push({ days: [day], window });
		});
		return list;
	});
	const anyTicked = $derived(ticked.some(Boolean));
	const clearable = $derived(ticked.some((t, day) => t && sleep[day]));

	/** "Mon–Thu", "Mon, Wed", "Mon–Wed, Fri": runs of three or more collapse into a range */
	function dayLabel(days: number[]) {
		const parts: string[] = [];
		for (let i = 0; i < days.length;) {
			let j = i;
			while (j + 1 < days.length && days[j + 1] === days[j] + 1) j++;
			if (j - i >= 2) parts.push(WEEKDAYS[days[i]] + '–' + WEEKDAYS[days[j]]);
			else for (let k = i; k <= j; k++) parts.push(WEEKDAYS[days[k]]);
			i = j + 1;
		}
		return parts.join(', ');
	}
	/** Load a group into the form: tick its days and show its times */
	function pick(days: number[], window: SleepWindow | null) {
		ticked = WEEKDAYS.map((_, day) => days.includes(day));
		if (window) { bedtime = clock(window.start); wake = clock(window.end); }
	}
	const OUTDATED = 'The server is running an older version of the app. Restart Sugar Rush, then retry.';
	function applySettings(conf:Config) {
		if (!Array.isArray(conf.settings.sleep)) throw new Error(OUTDATED);
		unit=conf.settings.unit_min;
		sleep=[...conf.settings.sleep];
		const first = groups.find((g) => g.window);
		if (first) pick(first.days, first.window); else ticked = WEEKDAYS.map(() => false);
	}
	const formState = () => JSON.stringify([unit, bedtime, wake, ticked]);
	async function load(fetchConfig = loadConfig) {
		const before=formState();
		try {
			const conf=await fetchConfig();
			if (!conf) return;
			// Keep what the user is typing if the form changed while the request was in flight
			if (formState()===before) applySettings(conf);
			else if (Array.isArray(conf.settings.sleep)) sleep=[...conf.settings.sleep];
			else throw new Error(OUTDATED);
			ready=true; error='';
		} catch(e) {error=errorText(e);}
	}
	onMount(()=>{
		const saved=cachedConfig();
		if (saved) {applySettings(saved); ready=true;}
		void load(loadInitialConfig);
	});
	async function save(next: (SleepWindow | null)[], message: string) {
		if (busy) return;
		busy=true;error=msg='';
		try {
			const settings=await time.prefs({unit_min:unit,sleep:next});
			unit=settings.unit_min;
			sleep=[...settings.sleep];
			msg=message;
			void loadConfig().catch(()=>{});
		} catch(e) {error=errorText(e);} finally {busy=false;}
	}
	function savePrefs() {
		const window = { start: minute(bedtime), end: minute(wake) };
		void save(sleep.map((w, day) => ticked[day] ? window : w), 'Time settings saved');
	}
	function clearTicked() {
		void save(sleep.map((w, day) => ticked[day] ? null : w), 'Sleep cleared for the ticked days');
	}
</script>
<section class="card stack"><h2 class="h2">Time settings</h2>
	{#if ready}
		<form class="stack prefs" onsubmit={(event)=>{event.preventDefault();savePrefs();}}>
			<div class="fields">
				<label class="field unit"><span class="label">Step size</span><select disabled={busy} bind:value={unit}>{#each [5,10,15] as n}<option value={n}>{n} min</option>{/each}</select></label>
				<label class="field"><span class="label">Bedtime</span><input type="time" required disabled={busy} bind:value={bedtime}/></label>
				<label class="field"><span class="label">Wake time</span><input type="time" required disabled={busy} bind:value={wake}/></label>
			</div>
			<fieldset class="days" disabled={busy}>
				<legend class="label">Sleep days</legend>
				{#each WEEKDAYS as name, day}
					<label class="day" title={WEEKDAY_NAMES[day]}><input type="checkbox" aria-label={WEEKDAY_NAMES[day]} bind:checked={ticked[day]}/>{name}</label>
				{/each}
			</fieldset>
			<div class="buttons">
				<button class="btn ghost sm" disabled={busy || (anyTicked && (!bedtime || !wake || bedtime===wake))}>Save time settings</button>
				<button type="button" class="btn ghost sm" disabled={busy || !clearable} onclick={clearTicked}>Clear ticked days</button>
			</div>
			<p class="hint">Saving sets the bedtime and wake time for the ticked days; other days keep theirs.</p>
		</form>
		<div class="week">
			<h3 class="label">Your week</h3>
			<ul>
				{#each groups as g (g.days.join())}
					<li><button type="button" class="row" disabled={busy} title="Edit these days" onclick={() => pick(g.days, g.window)}>
						<span class="when">{dayLabel(g.days)}</span>
						<span class:none={!g.window}>{g.window ? clock(g.window.start) + ' → ' + clock(g.window.end) : 'No sleep set'}</span>
					</button></li>
				{/each}
			</ul>
		</div>
	{/if}
	{#if error}<div class="notice warn" role="alert">{error} <button onclick={() => load()}>Retry</button></div>{/if}
	{#if msg}<div class="notice ok" role="status">{msg}</div>{/if}
</section>
<style>
	h2 { margin:0; }
	.fields { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; }
	.field { min-width:0; }
	.fields input,.fields select { min-height:44px; height:44px; width:100%; padding:0 12px; margin:0; font:inherit; font-size:16px; color:var(--ink); --fill: var(--soft); background: var(--pxr); --px: 1px; --frame: var(--line); border: var(--px) solid transparent; }
	.fields select:focus-visible { outline:2px solid var(--ink); outline-offset:2px; }
	.prefs .btn { min-height:44px; }
	.days { display:flex; flex-wrap:wrap; gap:6px 14px; border:0; padding:0; margin:0; }
	.days legend { width:100%; margin-bottom:6px; padding:0; }
	.day { display:inline-flex; align-items:center; gap:6px; min-height:32px; cursor:pointer; }
	.buttons { display:flex; flex-wrap:wrap; gap:8px; }
	.hint { margin:0; font-size:13px; color:var(--muted); }
	.week h3 { margin:0 0 6px; }
	.week ul { list-style:none; margin:0; padding:0; display:grid; gap:4px; }
	.row { display:flex; justify-content:space-between; gap:12px; width:100%; min-height:40px; padding:6px 10px; font:inherit; color:var(--ink); text-align:left; cursor:pointer; --fill: var(--soft); background: var(--pxr); --px: 1px; --frame: var(--line); border: var(--px) solid transparent; }
	.row:hover:not(:disabled) { --frame: var(--ink); }
	.row:focus-visible { outline:2px solid var(--ink); outline-offset:2px; }
	.when { font-weight:600; }
	.none { color:var(--muted); }
	@media(max-width:480px) {
		.fields { grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
		.unit { grid-column:1/-1; }
	}
</style>
