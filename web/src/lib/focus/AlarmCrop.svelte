<script lang="ts">
	// Pick an mp3, see its waveform, drag start/end handles (max 30 s), preview and save it as the device-local alarm
	import { decode, MAX_SEGMENT_SEC, playSegment, saveCustom, stop } from './alarm.ts';

	let { volume, saved, cancel }: { volume: number; saved: (name: string) => void; cancel: () => void } = $props();

	const BARS = 96;
	let file = $state<File | null>(null);
	let buffer = $state.raw<AudioBuffer | null>(null);
	let peaks = $state<number[]>([]);
	let start = $state(0);
	let end = $state(0);
	let error = $state('');
	let busy = $state(false);
	let wave: HTMLDivElement | undefined = $state();
	let dragging: 'start' | 'end' | null = null;

	const length = $derived(buffer?.duration ?? 0);
	const pct = (s: number) => (length ? (s / length) * 100 : 0);
	const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

	async function pick(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (!f) return;
		error = '';
		busy = true;
		try {
			const b = await decode(f);
			const data = b.getChannelData(0);
			const step = Math.max(1, Math.floor(data.length / BARS));
			const out: number[] = [];
			for (let i = 0; i < BARS; i++) {
				let max = 0;
				for (let j = i * step; j < Math.min(data.length, (i + 1) * step); j += 16) max = Math.max(max, Math.abs(data[j]));
				out.push(max);
			}
			const top = Math.max(0.0001, ...out);
			peaks = out.map((v) => v / top);
			file = f;
			buffer = b;
			start = 0;
			end = Math.min(b.duration, 10);
		} catch {
			error = 'This file could not be decoded. Try another mp3.';
		} finally { busy = false; }
	}

	function setStart(v: number) {
		start = Math.max(0, Math.min(v, end - 0.2));
		if (end - start > MAX_SEGMENT_SEC) end = start + MAX_SEGMENT_SEC;
	}
	function setEnd(v: number) {
		end = Math.min(length, Math.max(v, start + 0.2));
		if (end - start > MAX_SEGMENT_SEC) start = end - MAX_SEGMENT_SEC;
	}
	const at = (e: PointerEvent) => {
		const r = wave!.getBoundingClientRect();
		return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * length;
	};
	function down(e: PointerEvent) {
		if (!buffer || !wave) return;
		const t = at(e);
		dragging = Math.abs(t - start) <= Math.abs(t - end) ? 'start' : 'end';
		wave.setPointerCapture(e.pointerId);
		move(e);
	}
	function move(e: PointerEvent) {
		if (!dragging) return;
		if (dragging === 'start') setStart(at(e)); else setEnd(at(e));
	}
	const up = () => (dragging = null);
	function key(which: 'start' | 'end', e: KeyboardEvent) {
		const d = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -0.1 : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 0.1 : 0;
		if (!d) return;
		e.preventDefault();
		const step = e.shiftKey ? d * 10 : d;
		if (which === 'start') setStart(start + step); else setEnd(end + step);
	}

	async function save() {
		if (!file || busy) return;
		busy = true;
		try {
			stop();
			await saveCustom({ blob: file, name: file.name, startSec: start, endSec: end, volume });
			saved(file.name);
		} catch {
			error = 'Could not store the sound on this device.';
		} finally { busy = false; }
	}
</script>

<div class="crop">
	<label class="btn ghost sm pick">
		{file ? 'Choose another file' : 'Choose an mp3'}
		<input type="file" accept="audio/mpeg,.mp3" onchange={pick}/>
	</label>
	{#if buffer}
		<!-- Pointer dragging is a convenience; the handles are keyboard sliders too -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="wave" bind:this={wave} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}>
			<svg viewBox="0 0 {BARS} 40" preserveAspectRatio="none" shape-rendering="crispEdges" aria-hidden="true">
				{#each peaks as p, i (i)}<rect x={i + 0.15} y={20 - Math.max(0.5, p * 19)} width="0.7" height={Math.max(1, p * 38)} class:in={(i + 0.5) / BARS * length >= start && (i + 0.5) / BARS * length <= end}/>{/each}
			</svg>
			<span class="sel" style:left="{pct(start)}%" style:width="{pct(end) - pct(start)}%"></span>
			<span class="handle" role="slider" tabindex="0" aria-label="Start" aria-valuemin={0} aria-valuemax={length} aria-valuenow={start} aria-valuetext={fmt(start)} style:left="{pct(start)}%" onkeydown={(e) => key('start', e)}></span>
			<span class="handle" role="slider" tabindex="0" aria-label="End" aria-valuemin={0} aria-valuemax={length} aria-valuenow={end} aria-valuetext={fmt(end)} style:left="{pct(end)}%" onkeydown={(e) => key('end', e)}></span>
		</div>
		<div class="row times label"><span>{fmt(start)}</span><span class="spacer"></span><span>{(end - start).toFixed(1)} s (max {MAX_SEGMENT_SEC})</span><span class="spacer"></span><span>{fmt(end)}</span></div>
	{/if}
	{#if error}<div class="notice warn" role="alert">{error}</div>{/if}
	<div class="row">
		<button type="button" class="btn ghost sm" onclick={() => { stop(); cancel(); }}>Cancel</button>
		<span class="spacer"></span>
		<button type="button" class="btn ghost sm" disabled={!buffer} onclick={() => buffer && playSegment(buffer, start, end, volume)}>Preview</button>
		<button type="button" class="btn sm" disabled={!buffer || busy} onclick={save}>Save sound</button>
	</div>
</div>

<style>
	.crop { display: grid; gap: 10px; }
	.pick { position: relative; overflow: hidden; justify-self: start; }
	.pick input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
	.wave { position: relative; height: 64px; border-radius: var(--r-sm); background: var(--soft); touch-action: none; cursor: ew-resize; user-select: none; }
	svg { position: absolute; inset: 6px 0; width: 100%; height: calc(100% - 12px); }
	rect { fill: var(--ring); }
	rect.in { fill: var(--ink); }
	.sel { position: absolute; top: 0; bottom: 0; background: color-mix(in srgb, var(--pink) 25%, transparent); pointer-events: none; }
	.handle { position: absolute; top: -4px; bottom: -4px; width: 4px; margin-left: -2px; border-radius: 0; background: var(--pink-ink); }
	.handle::after { content: ''; position: absolute; top: 50%; left: 50%; width: 16px; height: 16px; margin: -8px 0 0 -8px; --px: 2px; clip-path: var(--pxclip); background: var(--pink-ink); box-shadow: 0 0 0 2px var(--card); }
	.handle:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
	.times { font-size: 12px; font-variant-numeric: tabular-nums; gap: 4px; }
</style>
