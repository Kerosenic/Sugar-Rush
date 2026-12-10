<script lang="ts">
	// Generic sheet: a bottom drawer on phones (swipe down to close), a centered dialog on desktop.
	// Backdrop tap / Esc / swipe down = soft close: with unsaved changes it just shakes and warns, no data loss; the x always closes outright.
	import { onMount, type Snippet } from 'svelte';
	let { title, close, children, locked = false, dirty = false, wide = false }: {
		title: string; close: () => void; children: Snippet; locked?: boolean; dirty?: boolean; wide?: boolean;
	} = $props();

	let dialog: HTMLDialogElement;
	let heading: HTMLHeadingElement;
	let leaving = $state(false), nudging = $state(false), warn = $state(false);
	let drag = $state(0), dragging = $state(false);
	let warnTimer: ReturnType<typeof setTimeout> | undefined;
	let closeTimer: ReturnType<typeof setTimeout> | undefined;
	let pressedOutside = false;

	const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

	onMount(() => {
		const opener = document.activeElement;
		dialog.showModal();
		heading.focus({ preventScroll: true });
		return () => {
			clearTimeout(warnTimer);
			clearTimeout(closeTimer);
			dialog.close();
			if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
		};
	});

	/** Close with the exit animation; force skips the unsaved-changes guard (called from outside after a successful save) */
	export function dismiss(force = false) {
		if (leaving || (locked && !force)) return;
		if (dirty && !force) {
			drag = 0;
			nudging = false;
			requestAnimationFrame(() => (nudging = true));
			warn = true;
			clearTimeout(warnTimer);
			warnTimer = setTimeout(() => (warn = false), 2400);
			return;
		}
		if (reduced()) return close();
		leaving = true;
		closeTimer = setTimeout(close, 180);
	}

	// Counts as a backdrop tap only when both press and release land on the backdrop, so dragging a text selection out of an input cannot close it
	const outside = (e: MouseEvent) => {
		const r = dialog.getBoundingClientRect();
		return e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
	};

	// Phone: drag down on the handle or header
	let startY = 0, startT = 0;
	function dragStart(e: PointerEvent) {
		if (!matchMedia('(max-width: 599px)').matches || (e.target as HTMLElement).closest('button')) return;
		dragging = true;
		startY = e.clientY;
		startT = performance.now();
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function dragMove(e: PointerEvent) {
		if (dragging) drag = Math.max(0, e.clientY - startY);
	}
	function dragEnd() {
		if (!dragging) return;
		dragging = false;
		const fast = drag / Math.max(1, performance.now() - startT) > 0.6;
		if (drag > 96 || (fast && drag > 24)) dismiss();
		else drag = 0;
	}
</script>

<dialog bind:this={dialog} aria-label={title} class:wide class:leaving class:nudging class:dragging
	style:--drag="{drag}px"
	onanimationend={(e) => { if (e.animationName.includes('nudge')) nudging = false; }}
	oncancel={(e) => { e.preventDefault(); dismiss(); }}
	onpointerdown={(e) => (pressedOutside = outside(e))}
	onclick={(e) => { if (pressedOutside && outside(e)) dismiss(); pressedOutside = false; }}>
	<!-- Swipe-down close is only a touch convenience; keyboards use Esc / the close button -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<header onpointerdown={dragStart} onpointermove={dragMove} onpointerup={dragEnd} onpointercancel={dragEnd}>
		<span class="handle" aria-hidden="true"></span>
		<h2 class="h2" tabindex="-1" bind:this={heading}>{title}</h2>
		{#if warn}<span class="warn" role="status">Unsaved changes</span>{/if}
		<button class="icon-btn tap" aria-label="Close" title="Close" disabled={locked} onclick={() => dismiss(true)}>
			<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>
		</button>
	</header>
	<div class="sheet-body">{@render children()}</div>
</dialog>

<style>
	dialog {
		width: min(480px, calc(100% - 32px)); max-width: 100%; max-height: min(86dvh, 820px);
		padding: 0; overflow: hidden; border: 1px solid var(--line); border-radius: var(--r-lg);
		color: var(--ink); background: var(--card); box-shadow: 0 18px 60px var(--shadow);
		transform: translateY(var(--drag));
	}
	dialog.wide { width: min(560px, calc(100% - 32px)); }
	dialog[open] { display: flex; flex-direction: column; }
	dialog::backdrop { background: var(--backdrop); }
	header { flex: none; position: relative; display: flex; align-items: center; gap: 8px; padding: 12px 12px 12px 20px; border-bottom: 1px solid var(--line); }
	h2 { flex: 1; min-width: 0; margin: 0; overflow-wrap: anywhere; } h2:focus { outline: 0; }
	.handle { display: none; }
	.warn { flex: none; font-size: 12px; color: var(--pink-ink); background: var(--pink-soft); border-radius: 999px; padding: 4px 10px; animation: fade var(--dur) var(--ease) both; }
	.sheet-body { overflow: auto; overscroll-behavior: contain; padding: 16px 20px 20px; }
	.sheet-body :global(button:focus-visible), header button:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
	/* Footer action area for children: sticks to the sheet's bottom edge so long forms need no scrolling to save */
	.sheet-body :global(.sheet-foot) {
		position: sticky; bottom: -20px; z-index: 1; margin: 4px -20px -20px; padding: 12px 20px 20px;
		background: linear-gradient(to bottom, transparent, var(--card) 14px); display: flex; gap: 8px; align-items: center;
	}

	@media (prefers-reduced-motion: no-preference) {
		dialog[open] { animation: modal-in var(--dur) var(--ease) backwards; }
		dialog[open]::backdrop { animation: fade var(--dur) ease-out backwards; }
		dialog.leaving { animation: modal-out .18s ease-in both; }
		dialog.leaving::backdrop { animation: fade .18s ease-in reverse both; }
		dialog.nudging { animation: modal-nudge .28s var(--ease); }
	}
	dialog:not(.dragging) { transition: transform var(--dur) var(--ease); }
	@keyframes modal-in { from { opacity: 0; transform: translateY(8px) scale(.97); } }
	@keyframes modal-out { to { opacity: 0; transform: translateY(6px) scale(.97); } }
	@keyframes modal-nudge { 40% { transform: scale(1.015); } }

	@media (max-width: 599px) {
		dialog { margin: auto 0 0; width: 100%; max-height: calc(100dvh - 40px); border-width: 1px 0 0; border-radius: var(--r-lg) var(--r-lg) 0 0; }
		dialog.wide { width: 100%; }
		header { padding: 18px 10px 8px 16px; touch-action: none; cursor: grab; }
		.handle { display: block; position: absolute; top: 7px; left: 50%; width: 36px; height: 4px; margin-left: -18px; border-radius: 2px; background: var(--line); }
		.sheet-body { padding: 12px 16px max(18px, env(safe-area-inset-bottom)); }
		.sheet-body :global(.sheet-foot) { bottom: calc(-1 * max(18px, env(safe-area-inset-bottom))); margin: 4px -16px calc(-1 * max(18px, env(safe-area-inset-bottom))); padding: 12px 16px max(18px, env(safe-area-inset-bottom)); }
		@media (prefers-reduced-motion: no-preference) {
			dialog[open] { animation-name: sheet-in; }
			dialog.leaving { animation-name: sheet-out; }
			dialog.nudging { animation-name: sheet-nudge; }
		}
	}
	@keyframes sheet-in { from { transform: translateY(100%); } }
	@keyframes sheet-out { from { transform: translateY(var(--drag)); } to { transform: translateY(100%); } }
	@keyframes sheet-nudge { 40% { transform: translateY(-10px); } }
</style>
