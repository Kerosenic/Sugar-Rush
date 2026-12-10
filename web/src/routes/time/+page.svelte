<script lang="ts">
	// Time: pomodoro + stopwatch with user-defined tiers. One screen, no scrolling on a phone.
	import Dial from '#lib/focus/Dial.svelte';
	import { display } from '#lib/focus/display.svelte.ts';
	import { pip } from '#lib/focus/pip.svelte.ts';
	import FocusSettings from '#lib/focus/FocusSettings.svelte';
	import FocusStats from '#lib/focus/FocusStats.svelte';
	import TierChips from '#lib/focus/TierChips.svelte';
	import TierSheet from '#lib/focus/TierSheet.svelte';
	import type { FocusTier } from '#lib/focus/client.ts';
	import { focusStore as f, MODES, parseMinutes } from '#lib/focus/timer.svelte.ts';
	import BuyFreeTime from '#lib/game/BuyFreeTime.svelte';
	import { wallet } from '#lib/game/wallet.svelte.ts';

	// The timer itself is started by the root layout, so alarms and bought-time billing work on every page

	let settingsOpen = $state(false);
	let tierEdit = $state<{ tier: FocusTier | null } | null>(null);

	const t = $derived(f.timer);
	const tier = $derived(display.tier);
	const pomodoro = $derived(display.pomodoro);
	const shownMs = $derived(display.shownMs);
	const digits = $derived(display.digits);
	// Stopwatch shows milliseconds after the seconds
	const fraction = $derived(pomodoro ? '' : '.' + String(Math.floor(shownMs % 1000)).padStart(3, '0'));
	// The shared clock ticks every 250 ms; a running stopwatch redraws every frame so the milliseconds move smoothly
	$effect(() => {
		if (pomodoro || !t.running) return;
		let raf = requestAnimationFrame(function frame() { f.now = Date.now(); raf = requestAnimationFrame(frame); });
		return () => cancelAnimationFrame(raf);
	});
	const progress = $derived(display.progress);
	const caption = $derived(display.caption);
	// Typing a duration: pomodoro modes only, and only before the run starts
	const editable = $derived(pomodoro && f.idle);
	const edit = (raw: string) => {
		const min = parseMinutes(raw);
		return min !== null && f.setMinutes(t.mode, min);
	};
	// Game mode: bought free time this break uses, and the buy prompt when it is gone
	const buying = $derived(f.paidKind && (t.outOfBank || f.needsBank));
	let buyBox: HTMLElement | undefined = $state();
	function main() {
		f.toggle();
		// Out of bought time: Start becomes "Buy free time" and points at the inline slider (a purchase then starts the break)
		if (buying) buyBox?.querySelector<HTMLElement>('input, button:not(:disabled)')?.focus();
	}
	const bankLeft = $derived.by(() => {
		const s = Math.ceil(f.bankLeftMs / 1000);
		return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
	});
	const dots = $derived(pomodoro ? Math.min(12, f.settings.long_every) : 0);
	const filled = $derived(t.mode === 'long' ? dots : t.cycle % f.settings.long_every);
</script>

<svelte:head><title>Time · Sugar Rush</title></svelte:head>

<div class="time page">
	<header class="head">
		<h1 class="h1">Time</h1>
		<span class="spacer"></span>
		{#if pip.supported}
			<button class="icon-btn tap" data-testid="pip-toggle" aria-pressed={pip.open} aria-label={pip.open ? 'Close floating timer' : 'Floating timer'}
				title={pip.open ? 'Close floating timer' : 'Floating timer (stays on top)'} onclick={() => void pip.toggle()}>
				<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><rect x="12" y="11.5" width="6.5" height="5" rx="1" fill={pip.open ? 'currentColor' : 'none'}/></svg>
			</button>
		{/if}
		<button class="icon-btn tap" aria-label="Timer settings" title="Timer settings" onclick={() => (settingsOpen = true)}>
			<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h8M17.5 8H20M4 16h2.5M12 16h8"/><path d="M15 5.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM9.5 13.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z"/></svg>
		</button>
	</header>

	<div class="seg modes" role="group" aria-label="Timer mode">
		{#each MODES as m (m.id)}
			<button aria-pressed={t.mode === m.id} onclick={() => f.setMode(m.id)}>{m.label}</button>
		{/each}
	</div>

	{#if !pomodoro}
		<div class="seg kinds" role="group" aria-label="Stopwatch kind">
			<button aria-pressed={t.swKind === 'work'} disabled={!f.idle} onclick={() => f.setSwKind('work')}>Work</button>
			<button aria-pressed={t.swKind === 'break'} disabled={!f.idle} onclick={() => f.setSwKind('break')}>Break</button>
		</div>
	{/if}

	<Dial {progress} {digits} {fraction} {caption} color={display.color} {dots} {filled} running={t.running} {editable} onedit={edit}>
		{#snippet below()}
			{#if f.paidKind}
				<span class="bank" data-testid="bank-left">{f.inFree ? 'Free break' : f.bankLeftMs > 0 ? `Free time left ${bankLeft}` : 'Free time 0:00'}</span>
			{/if}
		{/snippet}
	</Dial>

	<div class="controls">
		<button class="icon-btn tap" aria-label={pomodoro ? 'Reset' : 'Stop'} title={pomodoro ? 'Reset' : 'Stop and save'} disabled={f.idle} onclick={() => f.reset()}>
			{#if pomodoro}
				<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 1 0 2.5-5.8"/><path d="M4 4v4.5h4.5"/></svg>
			{:else}
				<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
			{/if}
		</button>
		<button class="main tap" aria-label={t.running ? 'Pause' : buying ? 'Buy free time' : 'Start'} title={buying ? 'Buy free time' : undefined} onclick={main}>
			{#if t.running}
				<svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>
			{:else}
				<svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>
			{/if}
		</button>
		<button class="icon-btn tap" class:hide={!pomodoro} aria-hidden={!pomodoro} tabindex={pomodoro ? 0 : -1} aria-label="Skip" title="Skip to next phase" onclick={() => f.skip()}>
			<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l8 6-8 6z"/><path d="M18 6v12"/></svg>
		</button>
	</div>

	{#if buying}
		<div class="card buy" role="region" aria-label="Buy free time" bind:this={buyBox}>
			<BuyFreeTime/>
			<button type="button" class="btn ghost sm" onclick={() => wallet.backToWork()}>Back to work</button>
		</div>
	{/if}

	<TierChips tiers={f.tiers} selected={t.tierId} disabled={f.isBreak} select={(id) => f.selectTier(id)}
		edit={(tier) => (tierEdit = { tier })} add={() => (tierEdit = { tier: null })}/>

	<FocusStats stats={f.view} tierId={t.tierId} color={tier?.color ?? null}/>

	{#if f.failed.length}
		<div class="notice warn row" role="alert">
			<span>{f.failed.length} session{f.failed.length > 1 ? 's' : ''} could not be saved: {f.failed[0].error}</span>
			<span class="spacer"></span><button class="link" onclick={() => f.discardFailed()}>Discard</button>
		</div>
	{:else if f.error}
		<div class="notice warn" role="alert">{f.error}</div>
	{/if}
</div>

{#if settingsOpen}<FocusSettings close={() => (settingsOpen = false)}/>{/if}
{#if tierEdit}<TierSheet tier={tierEdit.tier} close={() => (tierEdit = null)}/>{/if}

<style>
	.time { display: flex; flex-direction: column; gap: clamp(10px, 2dvh, 18px); max-width: 480px; margin: 0 auto; }
	.head { display: flex; align-items: center; gap: 8px; }
	.modes { display: flex; width: 100%; }
	.modes button { flex: 1; min-width: 0; padding: 0 6px; }
	.kinds { align-self: center; }
	.kinds button:disabled:not([aria-pressed=true]) { opacity: .4; }
	.bank { font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
	.buy { display: grid; gap: 10px; padding: 12px 14px; }
	.controls { display: flex; align-items: center; justify-content: center; gap: 28px; }
	.controls .icon-btn:disabled { opacity: .4; cursor: default; }
	.main { width: 68px; height: 68px; border-radius: 50%; display: grid; place-items: center; background: var(--ink); color: var(--on-ink); }
	.hide { visibility: hidden; }
	.notice.row { gap: 8px; font-size: 13px; }
	.link { color: inherit; text-decoration: underline; text-underline-offset: 3px; min-height: 32px; }
	/* Short phones (e.g. 320x568): shrink the dial and main button so the page still fits without scrolling */
	@media (max-height: 620px) { .time { --dial-size: min(64vw, 30dvh); } .main { width: 56px; height: 56px; } }
	@media (max-width: 360px) { .modes button { font-size: 13px; padding: 0 2px; } .controls { gap: 20px; } }
</style>
