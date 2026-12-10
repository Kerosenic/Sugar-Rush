<script lang="ts">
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
				<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 1 0 2.5-5.8"/><path d="M4 4v4.5h4.5"/></svg>
			{:else}
				<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
			{/if}
		</button>
		<button type="button" class="main" aria-label={t.running ? 'Pause' : 'Start'} disabled={buying} onclick={() => f.toggle()}>
			{#if t.running}
				<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>
			{:else}
				<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>
			{/if}
		</button>
		<button type="button" class:hide={!d.pomodoro} aria-hidden={!d.pomodoro} tabindex={d.pomodoro ? 0 : -1} aria-label="Skip" title="Skip to next phase" onclick={() => f.skip()}>
			<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l8 6-8 6z"/><path d="M18 6v12"/></svg>
		</button>
	</div>
</div>

<style>
	.mini {
		box-sizing: border-box; height: 100vh; padding: 4vmin 6vw; display: flex; flex-direction: column; align-items: center; justify-content: center;
		gap: 2.5vh; background: var(--bg); color: var(--ink); user-select: none; overflow: hidden;
	}
	.caption { display: flex; align-items: center; gap: 6px; max-width: 100%; font-size: clamp(11px, 7vh, 15px); color: var(--muted); }
	.caption i { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); }
	.caption span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.digits { font-size: min(24vw, 30vh); font-weight: 300; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; line-height: 1; }
	.bar { width: 100%; max-width: 420px; height: 4px; border-radius: 2px; background: var(--line); overflow: hidden; }
	.bar span { display: block; height: 100%; background: var(--accent); transition: width .3s linear; }
	.note { font-size: clamp(10px, 6vh, 13px); color: var(--muted); font-variant-numeric: tabular-nums; text-align: center; }
	.controls { display: flex; align-items: center; gap: 6vw; margin-top: 1vh; }
	button {
		display: grid; place-items: center; width: clamp(28px, 17vh, 44px); aspect-ratio: 1; padding: 0; border: 0; border-radius: 50%;
		background: transparent; color: var(--ink); cursor: pointer;
	}
	button:hover:not(:disabled) { background: var(--soft); }
	button:disabled { opacity: .4; cursor: default; }
	button svg { width: 55%; height: 55%; }
	button.main { width: clamp(34px, 22vh, 56px); background: var(--ink); color: var(--on-ink); }
	button.main:hover:not(:disabled) { background: var(--ink); opacity: .9; }
	.hide { visibility: hidden; }
	/* Very short window: keep just the caption, digits and controls */
	@media (max-height: 130px) { .bar, .note { display: none; } }
	@media (prefers-reduced-motion: reduce) { .bar span { transition: none; } }
</style>
