<script lang="ts">
	// Timer dial: pixel-block progress ring with big tabular digits and the pomodoro cycle dots underneath.
	// When editable, tapping the digits lets you type a new duration (onedit returns false for an invalid value).
	import type { Snippet } from 'svelte';
	import { tick } from 'svelte';

	let { progress, digits, fraction = '', caption, color, dots = 0, filled = 0, running = false, editable = false, onedit, below }: {
		progress: number; digits: string; fraction?: string; caption: string; color: string | null; dots?: number; filled?: number; running?: boolean;
		editable?: boolean; onedit?: (raw: string) => boolean; below?: Snippet;
	} = $props();

	// The ring is a rasterized pixel circle: every cell of a 50x50 grid whose center lies in a 2-cell-wide band.
	// Cells light up clockwise from 12 o'clock as progress grows (t = the cell's angle as a 0..1 fraction)
	const B = 4;
	const C = 200 / B / 2;
	const R_IN = C - 3.5;
	const R_OUT = C - 1.5;
	const blocks: { x: number; y: number; t: number }[] = [];
	for (let gy = 0; gy < 2 * C; gy++) {
		for (let gx = 0; gx < 2 * C; gx++) {
			const dx = gx + 0.5 - C;
			const dy = gy + 0.5 - C;
			const d = Math.hypot(dx, dy);
			if (d < R_IN || d >= R_OUT) continue;
			const t = (Math.atan2(dx, -dy) / (2 * Math.PI) + 1) % 1;
			blocks.push({ x: gx * B, y: gy * B, t });
		}
	}
	const p = $derived(Math.min(1, Math.max(0, progress)));

	let editing = $state(false);
	let draft = $state('');
	let initial = '';
	let invalid = $state(false);
	let input: HTMLInputElement | undefined = $state();

	// Leaving edit mode when the timer stops being editable (e.g. started from another tab)
	$effect(() => { if (!editable) editing = false; });

	async function open() {
		const parts = digits.split(':').map(Number);
		draft = String(parts.length === 3 ? parts[0] * 60 + parts[1] : parts[0]);
		initial = draft;
		invalid = false;
		editing = true;
		await tick();
		input?.select();
	}
	function close() {
		editing = false;
		invalid = false;
	}
	function commit() {
		if (onedit?.(draft)) close();
		else invalid = true;
	}
	// Leaving the field (e.g. iOS "Done", which has no Enter key) saves a valid changed value; anything else cancels.
	// Enter and Escape close first, so their blur does nothing
	function blur() {
		if (!editing) return;
		if (draft.trim() !== initial) onedit?.(draft);
		close();
	}
</script>

<div class="dial" class:running style:--ring={color ?? 'var(--muted)'}>
	<svg viewBox="0 0 200 200" shape-rendering="crispEdges" aria-hidden="true">
		{#each blocks as b, i (i)}<rect x={b.x} y={b.y} width={B} height={B} class:on={b.t < p} />{/each}
	</svg>
	<div class="center">
		<span class="caption">{caption}</span>
		{#if editing}
			<input class="digits edit" data-testid="focus-digits-input" inputmode="numeric" aria-label="Minutes" aria-invalid={invalid} bind:this={input} bind:value={draft}
				oninput={() => (invalid = false)} onblur={blur}
				onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') { e.preventDefault(); close(); } }}/>
		{:else if editable}
			<button type="button" class="digits" data-testid="focus-digits" aria-label="{digits}, tap to change the minutes" title="Tap to change the minutes" onclick={open}>{digits}</button>
		{:else}
			<span class="digits" data-testid="focus-digits" role="timer" aria-live="off">{digits}{#if fraction}<small>{fraction}</small>{/if}</span>
		{/if}
		{#if invalid}
			<span class="err" role="alert">Whole minutes, 1–180</span>
		{:else if dots > 0}
			<span class="dots" aria-label="{filled} of {dots} focus sessions done">
				{#each Array.from({ length: dots }, (_, i) => i) as i (i)}<i class:on={i < filled}></i>{/each}
			</span>
		{:else}
			<span class="dots" aria-hidden="true"></span>
		{/if}
		{@render below?.()}
	</div>
</div>

<style>
	.dial { position: relative; width: var(--dial-size, min(68vw, 34dvh, 300px)); aspect-ratio: 1; margin: 0 auto; }
	svg { width: 100%; height: 100%; display: block; }
	rect { fill: var(--line); transition: fill var(--dur-fast) steps(1, end); }
	rect.on { fill: var(--ring); }
	.center { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 4px; }
	.caption { font-family: var(--font-pixel); font-size: 14px; color: var(--muted); letter-spacing: .02em; }
	.digits { font-family: var(--font-pixel); font-size: clamp(42px, min(15vw, 7.5dvh), 64px); font-weight: 500; font-variant-numeric: tabular-nums; letter-spacing: 0; line-height: 1; }
	button.digits { color: inherit; padding: 0 4px; cursor: text; --fill: transparent; --px: 2px; --frame: var(--fill); border: var(--px) solid transparent; background: var(--pxr); }
	button.digits:hover { --fill: var(--soft); }
	input.edit { width: 4ch; text-align: center; --frame: var(--line); border: var(--px) solid transparent; --fill: var(--card); background: var(--pxr); color: var(--ink); font-family: var(--font-pixel); outline: none; padding: 0; }
	input.edit:focus-visible { --frame: var(--ink); }
	input.edit[aria-invalid=true] { --frame: var(--danger); }
	.err { font-size: 12px; color: var(--danger); min-height: 8px; }
	.digits small { font-size: .45em; color: var(--muted); letter-spacing: 0; }
	.dots { display: flex; gap: 6px; height: 8px; margin-top: 4px; }
	.dots i { width: 7px; height: 7px; clip-path: var(--notch1); background: var(--line); }
	.dots i.on { background: var(--ring); }
	@media (prefers-reduced-motion: reduce) { rect { transition: none; } }
</style>
