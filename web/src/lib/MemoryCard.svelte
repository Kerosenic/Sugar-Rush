<script lang="ts">
	// Rainbow jar memory card: a pastel holographic keepsake for one remembered task.
	// Shows the live task (title / tier / note follow edits) plus when it was completed and remembered.
	import Sheet from './Sheet.svelte';
	import { favorites } from './favorites.svelte.ts';
	import { store } from './store.svelte.ts';
	import { taxonomy } from './taxonomy.svelte.ts';

	let { id, close }: { id: string; close: () => void } = $props();

	let sheet: Sheet;
	const t = $derived(store.tasks[id]);
	const fav = $derived(favorites.get(id));
	const subs = $derived(store.children(id));
	const subsDone = $derived(subs.filter((k) => k.status === 'done').length);

	const date = (iso: string | null | undefined) =>
		iso ? new Date(iso).toLocaleDateString('en-US', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric' }) : '—';

	// The task left the jar (un-completed or deleted elsewhere): nothing left to show
	$effect(() => {
		if (!fav) sheet?.dismiss(true);
	});

	// Holo tilt: the card leans toward the pointer and the foil shine follows it
	let card = $state<HTMLElement>();
	function tilt(e: PointerEvent) {
		if (!card || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		const r = card.getBoundingClientRect();
		const x = (e.clientX - r.left) / r.width;
		const y = (e.clientY - r.top) / r.height;
		card.style.setProperty('--mx', `${x * 100}%`);
		card.style.setProperty('--my', `${y * 100}%`);
		card.style.setProperty('--rx', `${(0.5 - y) * 8}deg`);
		card.style.setProperty('--ry', `${(x - 0.5) * 10}deg`);
	}
	function untilt() {
		for (const k of ['--mx', '--my', '--rx', '--ry']) card?.style.removeProperty(k);
	}

	function remove() {
		void favorites.remove(id);
		sheet.dismiss(true);
	}
</script>

<Sheet bind:this={sheet} title="Memory" {close}>
	{#if t && fav}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<article class="holo" data-testid="memory-card" bind:this={card} onpointermove={tilt} onpointerleave={untilt}>
			<div class="inner">
				<header class="top">
					<span class="badge">Remembered Forever</span>
					{#if t.tier}<span class="tier" style:--tier-color={taxonomy.tierColor(t.tier)}>{taxonomy.tierName(t.tier)}</span>{/if}
				</header>
				<h3 class="title">{t.title}</h3>
				{#if t.note}<p class="note">{t.note}</p>{/if}
				<dl class="facts">
					<div><dt>Completed</dt><dd>{date(t.completed_at)}</dd></div>
					<div><dt>Remembered</dt><dd>{date(fav.added_at)}</dd></div>
					{#if subs.length}<div><dt>Subtasks</dt><dd>{subsDone}/{subs.length} done</dd></div>{/if}
				</dl>
			</div>
		</article>
		<div class="actions">
			<button class="remove" data-testid="memory-remove" onclick={remove}>Remove from rainbow jar</button>
		</div>
	{/if}
</Sheet>

<style>
	.holo {
		--mx: 50%; --my: 50%; --rx: 0deg; --ry: 0deg;
		position: relative; isolation: isolate; overflow: hidden;
		--px: 3px; clip-path: var(--pxclip); padding: 6px;
		/* Pastel rainbow frame */
		/* Horizontal so repeated tiles join seamlessly while the animation slides it
		   (a diagonal gradient leaves a hard seam where tiles meet). */
		background: linear-gradient(90deg, #ffb3c7, #ffd6a5, #fdffb6, #caffbf, #9bf6ff, #a0c4ff, #bdb2ff, #ffc6ff, #ffb3c7);
		background-size: 300% 100%;
		box-shadow: 4px 4px 0 rgba(189, 178, 255, 0.6);
		transform: perspective(700px) rotateX(var(--rx)) rotateY(var(--ry));
		transition: transform 0.25s ease-out;
		color: #3b3346;
	}
	.inner {
		position: relative; z-index: 1;
		--px: 2px; clip-path: var(--pxclip); padding: 18px 18px 16px;
		display: grid; gap: 12px;
		/* Pale pastel card face with a soft iridescent wash */
		background:
			radial-gradient(circle at 18% 12%, rgba(255, 255, 255, 0.9), transparent 45%),
			linear-gradient(160deg, #fff0f6 0%, #fff8e8 22%, #f4ffe9 44%, #eafaff 66%, #f1edff 84%, #fff0fb 100%);
	}
	/* Foil sheen: diagonal rainbow bands that drift, plus a bright spot that follows the pointer */
	.holo::before, .holo::after { content: ''; position: absolute; inset: 0; z-index: 2; pointer-events: none; border-radius: inherit; }
	.holo::before {
		background: repeating-linear-gradient(115deg,
			rgba(255, 179, 199, 0.28) 0%, rgba(253, 255, 182, 0.28) 6%, rgba(155, 246, 255, 0.28) 12%, rgba(189, 178, 255, 0.28) 18%, rgba(255, 179, 199, 0.28) 24%);
		background-size: 200% 200%;
		mix-blend-mode: color-dodge; opacity: 0.55;
	}
	.holo::after {
		background:
			radial-gradient(circle at var(--mx) var(--my), rgba(255, 255, 255, 0.55), transparent 42%),
			radial-gradient(circle at 80% 20%, rgba(255, 255, 255, 0.9) 0 1px, transparent 2px),
			radial-gradient(circle at 25% 75%, rgba(255, 255, 255, 0.9) 0 1px, transparent 2px),
			radial-gradient(circle at 62% 58%, rgba(255, 255, 255, 0.8) 0 1px, transparent 2px);
		mix-blend-mode: soft-light;
	}
	@media (prefers-reduced-motion: no-preference) {
		.holo { animation: frame 9s linear infinite; }
		.holo::before { animation: foil 7s linear infinite; }
	}
	@keyframes frame { to { background-position: 300% 0; } }
	@keyframes foil { to { background-position: 200% 200%; } }

	.top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	.badge { font-size: 12px; font-weight: 600; letter-spacing: 0.02em; padding: 4px 10px; --px: 2px; clip-path: var(--pxclip); background: rgba(255, 255, 255, 0.75); color: #7a5aa6; }
	.tier { font-size: 12px; padding: 3px 10px; --px: 2px; clip-path: var(--pxclip); background: color-mix(in srgb, var(--tier-color) 35%, white); color: #3b3346; }
	.title { margin: 0; font-size: 22px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
	.note { margin: 0; font-size: 14px; line-height: 1.5; color: #5d5468; white-space: pre-wrap; overflow-wrap: anywhere; }
	.facts { margin: 0; display: grid; gap: 6px; padding-top: 10px; border-top: 1px dashed rgba(122, 90, 166, 0.3); }
	.facts div { display: flex; justify-content: space-between; gap: 12px; font-size: 13px; }
	.facts dt { color: #7d7389; }
	.facts dd { margin: 0; font-variant-numeric: tabular-nums; }

	.actions { display: flex; align-items: center; justify-content: flex-end; gap: 12px; margin-top: 16px; flex-wrap: wrap; }
	.remove { min-height: 44px; padding: 0 4px; color: var(--danger); font-size: 14px; }
</style>
