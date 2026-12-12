<script lang="ts">
	import PixelIcon from '#lib/PixelIcon.svelte';
	// Compact timer for the always-on-top Picture-in-Picture window: caption, digits, progress bar and the main controls.
	// It reads the same store as the Time page, so both stay in sync; everything scales with the window size.
	import { display as d } from './display.svelte.ts';
	import { focusStore as f } from './timer.svelte.ts';

	const t = $derived(f.timer);
	const buying = $derived(f.paidKind && (t.outOfBank || f.needsBank));
	const bankLeft = $derived.by(() => {
		const s = Math.ceil(f.bankLeftMs / 1000);
		return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
	});
	const note = $derived(buying ? 'Out of free time, buy more in Sugar Rush'
		: f.paidKind ? (f.inFree ? 'Free break' : `Free time left ${bankLeft}`) : '');
</script>

<div class="mini" class:running={t.running} style:--accent={d.color ?? 'var(--muted)'} data-testid="pip-timer">
	<div class="caption"><i></i><span>{d.caption}</span></div>
	<div class="digits" role="timer" aria-live="off">{d.digits}</div>
	<div class="bar" aria-hidden="true"><span style:width="{Math.min(1, Math.max(0, d.progress)) * 100}%"></span></div>
	{#if note}<div class="note">{note}</div>{/if}
	<div class="controls">
		<button type="button" aria-label={d.pomodoro ? 'Reset' : 'Stop'} title={d.pomodoro ? 'Reset' : 'Stop and save'} disabled={f.idle} onclick={() => f.reset()}>
			{#if d.pomodoro}
				<PixelIcon name="restart" />
			{:else}
				<PixelIcon name="stop" />
			{/if}
		</button>
		<button type="button" class="main" aria-label={t.running ? 'Pause' : 'Start'} disabled={buying} onclick={() => f.toggle()}>
			{#if t.running}
				<PixelIcon name="pause" />
			{:else}
				<PixelIcon name="play" />
			{/if}
		</button>
		<button type="button" class:hide={!d.pomodoro} aria-hidden={!d.pomodoro} tabindex={d.pomodoro ? 0 : -1} aria-label="Skip" title="Skip to next phase" onclick={() => f.skip()}>
			<PixelIcon name="skip" />
		</button>
	</div>
</div>

<style>
	.mini {
		box-sizing: border-box; height: 100vh; padding: 4vmin 6vw; display: flex; flex-direction: column; align-items: center; justify-content: center;
		gap: 2.5vh; background: var(--bg); color: var(--ink); user-select: none; overflow: hidden;
	}
	.caption { display: flex; align-items: center; gap: 6px; max-width: 100%; font-family: var(--font-pixel); font-size: clamp(11px, 7vh, 15px); color: var(--muted); letter-spacing: .02em; }
	.caption i { flex: none; width: 8px; height: 8px; clip-path: var(--notch1); background: var(--accent); }
	.caption span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.digits { font-family: var(--font-pixel); font-size: min(22vw, 30vh); font-weight: 400; font-variant-numeric: tabular-nums; letter-spacing: 0; line-height: 1; }
	/* Pixel-block progress bar, like the dial ring: square cells with 2px gaps */
	.bar {
		--cell: 6px; --gap: 2px;
		width: 100%; max-width: 420px; height: var(--cell); position: relative;
		-webkit-mask: repeating-linear-gradient(90deg, #000 0 var(--cell), transparent var(--cell) calc(var(--cell) + var(--gap)));
		mask: repeating-linear-gradient(90deg, #000 0 var(--cell), transparent var(--cell) calc(var(--cell) + var(--gap)));
		background: var(--line);
	}
	.bar span { display: block; height: 100%; background: var(--accent); transition: width .3s steps(4, end); }
	.note { font-size: clamp(10px, 6vh, 13px); color: var(--muted); font-variant-numeric: tabular-nums; text-align: center; }
	.controls { display: flex; align-items: center; gap: 6vw; margin-top: 1vh; }
	button {
		display: grid; place-items: center; width: clamp(28px, 17vh, 44px); aspect-ratio: 1; padding: 0; --px: 2px; border: var(--px) solid transparent; --fill: transparent; --frame: var(--fill);
		background: var(--pxr); color: var(--ink); cursor: pointer;
	}
	button:hover:not(:disabled) { --fill: var(--soft); }
	button:disabled { opacity: .4; cursor: default; }
	button :global(svg) { width: 55%; height: 55%; }
	button.main { width: clamp(34px, 22vh, 56px); background: var(--ink); color: var(--on-ink); }
	button.main:hover:not(:disabled) { background: var(--ink); opacity: .9; }
	.hide { visibility: hidden; }
	/* Very short window: keep just the caption, digits and controls */
	@media (max-height: 130px) { .bar, .note { display: none; } }
	@media (prefers-reduced-motion: reduce) { .bar span { transition: none; } }
</style>
