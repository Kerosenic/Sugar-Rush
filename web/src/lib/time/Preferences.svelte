<script lang="ts">
	import { onMount } from 'svelte';
	import { errorText } from '#lib/api.ts';
	import { time, clock, minute, type Config } from './client.ts';
	import { cachedConfig, loadConfig } from './cache.ts';
	let { loadInitialConfig }: { loadInitialConfig: typeof loadConfig } = $props();
	let ready=$state(false), busy=$state(false), error=$state(''), msg=$state('');
	let unit=$state(10), bedtime=$state('22:30'), wake=$state('08:00');
	function applySettings(conf:Config) {
		unit=conf.settings.unit_min;
		bedtime=clock(conf.settings.sleep_start);
		wake=clock(conf.settings.sleep_end);
	}
	async function load(fetchConfig = loadConfig) {
		const before={unit,bedtime,wake};
		try {
			const conf=await fetchConfig();
			if (!conf) return;
			if (unit===before.unit && bedtime===before.bedtime && wake===before.wake) applySettings(conf);
			ready=true; error='';
		} catch(e) {error=errorText(e);}
	}
	onMount(()=>{
		const saved=cachedConfig();
		if (saved) {applySettings(saved); ready=true;}
		void load(loadInitialConfig);
	});
	async function save(action:()=>Promise<void>,message:string) {
		if (busy) return;
		busy=true;error=msg='';
		try { await action(); msg=message; void loadConfig().catch(()=>{}); } catch(e) {error=errorText(e);} finally {busy=false;}
	}
	function savePrefs() {
		void save(async()=>{
			const settings=await time.prefs({unit_min:unit,sleep_start:minute(bedtime),sleep_end:minute(wake)});
			unit=settings.unit_min;
			bedtime=clock(settings.sleep_start);
			wake=clock(settings.sleep_end);
		},'Time settings saved');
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
			<button class="btn ghost sm" disabled={busy || !bedtime || !wake || bedtime===wake}>Save time settings</button>
		</form>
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
	@media(max-width:480px) {
		.fields { grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
		.unit { grid-column:1/-1; }
	}
</style>
