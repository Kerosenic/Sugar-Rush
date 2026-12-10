<script lang="ts">
	// Timer dial: SVG progress ring with big tabular digits and the pomodoro cycle dots underneath.
	// When editable, tapping the digits lets you type a new duration (onedit returns false for an invalid value).
	import type { Snippet } from 'svelte';
	import { tick } from 'svelte';

	let { progress, digits, fraction = '', caption, color, dots = 0, filled = 0, running = false, editable = false, onedit, below }: {
		progress: number; digits: string; fraction?: string; caption: string; color: string | null; dots?: number; filled?: number; running?: boolean;
		editable?: boolean; onedit?: (raw: string) => boolean; below?: Snippet;
	} = $props();

	const R = 92;
	const C = 2 * Math.PI * R;
	const offset = $derived(C * (1 - Math.min(1, Math.max(0, progress))));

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
	<svg viewBox="0 0 200 200" aria-hidden="true">
		<circle class="track" cx="100" cy="100" r={R}/>
		<circle class="bar" cx="100" cy="100" r={R} stroke-dasharray={C} stroke-dashoffset={offset} transform="rotate(-90 100 100)"/>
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
	circle { fill: none; stroke-width: 7; }
	.track { stroke: var(--line); }
	.bar { stroke: var(--ring); stroke-linecap: round; transition: stroke-dashoffset .3s linear, stroke var(--dur); }
	.center { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 4px; }
	.caption { font-size: 13px; color: var(--muted); letter-spacing: .02em; }
	.digits { font-size: clamp(40px, min(14vw, 7dvh), 60px); font-weight: 300; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; line-height: 1; }
	button.digits { color: inherit; padding: 0 4px; border-radius: var(--r-sm); cursor: text; }
	button.digits:hover { background: var(--soft); }
	input.edit { width: 4ch; text-align: center; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--card); color: var(--ink); font-family: inherit; outline: none; padding: 0; }
	input.edit:focus-visible { border-color: var(--ink); }
	input.edit[aria-invalid=true] { border-color: var(--danger); }
	.err { font-size: 12px; color: var(--danger); min-height: 8px; }
	.digits small { font-size: .45em; color: var(--muted); letter-spacing: 0; }
	.dots { display: flex; gap: 6px; height: 8px; margin-top: 4px; }
	.dots i { width: 7px; height: 7px; border-radius: 50%; background: var(--line); }
	.dots i.on { background: var(--ring); }
	@media (prefers-reduced-motion: reduce) { .bar { transition: none; } }
</style>
