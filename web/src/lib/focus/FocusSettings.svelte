<script lang="ts">
	// Timer settings sheet: durations and auto-start are synced to the server; the alarm sound and volume are per device.
	import { onMount } from 'svelte';
	import { errorText } from '#lib/api.ts';
	import Sheet from '#lib/Sheet.svelte';
	import { taxonomy } from '#lib/taxonomy.svelte.ts';
	import AlarmCrop from './AlarmCrop.svelte';
	import { chime, loadCustom, prefs, removeCustom, ring, savePrefs, stop, type AlarmPrefs } from './alarm.ts';
	import { focusStore } from './timer.svelte.ts';

	let { close }: { close: () => void } = $props();

	const initial = { ...focusStore.settings };
	let work = $state(initial.work_min);
	let short = $state(initial.short_min);
	let long = $state(initial.long_min);
	let every = $state(initial.long_every);
	let auto = $state(initial.auto_start);
	// Breaks are logged in the journal under this tier; none files them as Untiered
	let breakTier = $state<number | null>(initial.break_tier);
	let busy = $state(false);
	let error = $state('');
	let sheet: Sheet | undefined = $state();

	let alarm = $state<AlarmPrefs>(prefs());
	let customName = $state<string | null>(null);
	let cropping = $state(false);

	onMount(() => {
		void loadCustom().then((a) => (customName = a?.name ?? null));
		return stop;
	});

	const dirty = $derived(work !== initial.work_min || short !== initial.short_min || long !== initial.long_min || every !== initial.long_every || auto !== initial.auto_start || breakTier !== initial.break_tier);
	const valid = $derived([work, short, long].every((m) => Number.isInteger(m) && m >= 1 && m <= 180) && Number.isInteger(every) && every >= 2 && every <= 12);

	function setAlarm(p: Partial<AlarmPrefs>) {
		alarm = { ...alarm, ...p };
		savePrefs(alarm);
	}

	async function save() {
		if (busy || !valid) return;
		busy = true;
		error = '';
		try {
			await focusStore.saveSettings({ work_min: work, short_min: short, long_min: long, long_every: every, auto_start: auto, break_tier: breakTier });
			sheet?.dismiss(true);
		} catch (e) {
			error = errorText(e);
		} finally { busy = false; }
	}

	async function forget() {
		await removeCustom().catch(() => {});
		customName = null;
		setAlarm({ kind: 'default' });
	}
</script>

<Sheet bind:this={sheet} title="Timer settings" {close} {dirty} locked={busy}>
	<form class="form" onsubmit={(e) => { e.preventDefault(); save(); }}>
		<div class="grid3">
			<label>Focus (min)<input type="number" inputmode="numeric" min="1" max="180" bind:value={work} required/></label>
			<label>Short break<input type="number" inputmode="numeric" min="1" max="180" bind:value={short} required/></label>
			<label>Long break<input type="number" inputmode="numeric" min="1" max="180" bind:value={long} required/></label>
		</div>
		<label>Long break every (focus sessions)<input type="number" inputmode="numeric" min="2" max="12" bind:value={every} required/></label>
		<label class="check"><input type="checkbox" bind:checked={auto}/> Auto-start the next phase</label>
		<label>Break tier (breaks are logged under it)
			<select data-testid="break-tier" value={breakTier === null ? '' : String(breakTier)} onchange={(e) => (breakTier = e.currentTarget.value ? Number(e.currentTarget.value) : null)}>
				<option value="">None (Untiered)</option>
				{#each taxonomy.tiers as t (t.id)}<option value={String(t.id)}>{t.name}</option>{/each}
			</select>
		</label>

		<div class="group" role="group" aria-label="Alarm">
			<span>Alarm (this device)</span>
			<div class="seg">
				<button type="button" aria-pressed={alarm.kind === 'default'} onclick={() => setAlarm({ kind: 'default' })}>Default</button>
				<button type="button" aria-pressed={alarm.kind === 'custom'} onclick={() => { if (customName) setAlarm({ kind: 'custom' }); else cropping = true; }}>Custom</button>
			</div>
			{#if customName && !cropping}
				<div class="row file"><span class="name">{customName}</span><span class="spacer"></span>
					<button type="button" class="link" onclick={() => (cropping = true)}>Replace</button>
					<button type="button" class="link" onclick={forget}>Remove</button>
				</div>
			{/if}
			{#if cropping}
				<AlarmCrop volume={alarm.volume} cancel={() => (cropping = false)}
					saved={(name) => { customName = name; cropping = false; setAlarm({ kind: 'custom' }); }}/>
			{/if}
			<div class="vol"><span>Volume</span>
				<span class="row"><input type="range" aria-label="Volume" min="0" max="1" step="0.05" value={alarm.volume} oninput={(e) => setAlarm({ volume: Number(e.currentTarget.value) })}/>
					<button type="button" class="btn ghost sm" onclick={() => (alarm.kind === 'custom' ? ring() : chime(alarm.volume))}>Test</button></span>
			</div>
		</div>

		{#if error}<div class="notice warn" role="alert">{error}</div>{/if}
		<div class="sheet-foot"><button class="btn sm grow" disabled={busy || !valid}>Save</button></div>
	</form>
</Sheet>

<style>
	.form { display: grid; gap: 16px; }
	label, .group { display: grid; gap: 6px; font-size: 13px; color: var(--muted); min-width: 0; }
	input[type=number], select { width: 100%; min-width: 0; min-height: 44px; --px: 1px; --frame: var(--line); border: var(--px) solid transparent; --fill: var(--soft); background: var(--pxr); padding: 0 12px; font: inherit; font-size: 16px; color: var(--ink); outline: none; }
	input[type=number]:focus-visible, select:focus-visible { --frame: var(--ink); --fill: var(--card); }
	.grid3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
	.check { display: flex; align-items: center; gap: 10px; font-size: 15px; color: var(--ink); min-height: 44px; }

	.seg { justify-self: start; }
	.file { font-size: 14px; color: var(--ink); gap: 8px; }
	.name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.link { min-height: 36px; padding: 0 6px; color: var(--muted); font-size: 13px; text-decoration: underline; text-underline-offset: 3px; }
	.vol { display: grid; gap: 6px; }
	.vol .row { gap: 10px; }
	input[type=range] { flex: 1; min-width: 0; accent-color: var(--ink); }
	.grow { flex: 1; }
</style>
