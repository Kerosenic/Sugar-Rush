<script lang="ts">
	// Draft input row: Enter submits and starts the next one, Tab indents into a subtask, Shift+Tab outdents, Esc exits
	import { store } from './store.svelte.ts';
	import { setKidsHidden, ui, type Draft } from './ui.svelte.ts';

	let { depth }: { depth: number } = $props();
	let input = $state<HTMLInputElement>();
	let owner: Draft | null = null;

	$effect(() => {
		owner = ui.draft;
		if (owner) input?.focus();
	});

	function onkey(e: KeyboardEvent) {
		const d = ui.draft;
		if (!d || e.isComposing) return;
		if (e.key === 'Enter') {
			e.preventDefault();
			if (!d.text.trim()) {
				ui.draft = null;
				return;
			}
			const nid = store.add(d.text, d.parent, { after: d.after });
			if (nid) ui.draft = { parent: d.parent, after: nid, text: '' };
		} else if (e.key === 'Tab') {
			e.preventDefault();
			if (e.shiftKey) {
				const p = d.parent ? store.tasks[d.parent] : null;
				if (p) ui.draft = { parent: p.parent_id, after: p.id, text: d.text };
			} else if (d.after) {
				setKidsHidden(d.after, false);
				ui.draft = { parent: d.after, text: d.text };
			}
		} else if (e.key === 'Escape') {
			ui.draft = null;
		}
	}

	function onblur() {
		const d = owner;
		// When the draft is swapped for a new object (Tab re-indent) the old input loses focus, and it must not close then
		if (d && !d.text.trim()) setTimeout(() => {
			if (ui.draft === d && document.activeElement !== input) ui.draft = null;
		}, 0);
	}
</script>

<!-- Geometry matches TaskNode: fold slot + checkbox column + title, so the draft input and task titles share a left edge -->
<div class="draft task-level" style="--d:{depth}">
	<span class="fold-slot"></span>
	<span class="chk"><span class="dot"></span></span>
	<input
		bind:this={input}
		data-testid="draft"
		placeholder={depth === 0 ? 'New task (can start with T2)' : 'Subtask'}
		value={ui.draft?.text ?? ''}
		oninput={(e) => ui.draft && (ui.draft.text = e.currentTarget.value)}
		onkeydown={onkey}
		{onblur}
	/>
</div>

<style>
	.draft { display: flex; align-items: center; gap: var(--task-gap); min-height: 44px; padding-left: calc(var(--task-inset) + var(--level-indent)); }
	.fold-slot { width: var(--task-fold); height: 28px; flex: none; }
	.chk { width: var(--task-check); height: 44px; display: grid; place-items: center; flex: none; }
	.dot { width: var(--task-ring); height: var(--task-ring); border-radius: 50%; border: 2px dashed var(--line); flex: none; }
	input { flex: 1; min-width: 0; height: 40px; border: 0; border-bottom: 2px solid var(--pink); background: transparent; font-size: 16px; outline: none; padding: 0; }
	@media (min-width: 900px) {
		.draft { min-height: 48px; }
		input { font-size: 17px; }
	}
</style>
