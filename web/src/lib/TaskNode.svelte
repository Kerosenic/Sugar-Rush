<script lang="ts">
	import { openTask } from '#lib/task-sheet.ts';
	// Recursive task row: unlimited depth; checking a top-level task puts the whole block in the candy jar (undoable), checking a subtask only checks itself
	import TaskNode from './TaskNode.svelte';
	import Draft from './Draft.svelte';
	import { sortHandle } from './task-sort.ts';
	import { store } from './store.svelte.ts';
	import { taxonomy } from './taxonomy.svelte.ts';
	import { toast } from './toast.svelte.ts';
	import { isTaskHidden, kidsHidden, setKidsHidden, setTaskHidden, ui } from './ui.svelte.ts';
	import { gameStore, taskValueMilli } from './game/game.svelte.ts';

	let { id, depth = 0, sortable = false, completed }: {
		id: string;
		depth?: number;
		sortable?: boolean;
		completed?: ReadonlySet<string>;
	} = $props();

	const t = $derived(store.tasks[id]);
	const kids = $derived(store.children(id).filter((k) => !completed || completed.has(k.id)));
	const isTop = $derived(t?.parent_id == null);
	const done = $derived(t?.status === 'done');
	const allKidsDone = $derived(kids.length > 0 && kids.every((k) => k.status === 'done' || k.status === 'cancelled'));
	let completedHidden = $state(true);
	const hidden = $derived(kids.length > 0 && (completed ? completedHidden : kidsHidden(id)));

	function fold() {
		if (completed) completedHidden = !hidden;
		else setKidsHidden(id, !hidden);
	}

	function addChild(first: boolean) {
		setKidsHidden(id, false);
		ui.draft = { parent: id, after: first ? null : undefined, text: '' };
	}

	function focusRow(rid: string) {
		setTimeout(() => document.querySelector<HTMLInputElement>(`input[data-tid="${rid}"]`)?.focus(), 0);
	}

	function check() {
		if (isTop && !done) toast.show('Added to the candy jar 🍬', store.complete(id));
		else store.toggle(id);
	}

	function onkey(e: KeyboardEvent) {
		if (e.isComposing) return;
		const el = e.currentTarget as HTMLInputElement;
		if (e.key === 'Enter') {
			e.preventDefault();
			if (el.value.trim() && el.value !== t.title) store.edit(id, { title: el.value.trim() });
			if (isTop) addChild(true);
			else ui.draft = { parent: t.parent_id, after: id, text: '' };
		} else if (e.key === 'Tab') {
			e.preventDefault();
			e.shiftKey ? store.outdent(id) : store.indent(id);
			focusRow(id);
		} else if (e.key === 'Backspace' && el.value === '') {
			e.preventDefault();
			toast.show('Deleted', store.remove(id));
		}
	}

	// Game mode: what finishing this row is worth. A done task shows what it actually earned:
	// its award, or its value if it was completed here and the server has not answered yet, else nothing
	const worth = $derived.by(() => {
		if (!gameStore.enabled || !t) return 0;
		const award = gameStore.snap?.awards[id];
		if (!done) return taskValueMilli(t, gameStore.settings) / 1000;
		if (award !== undefined) return isTop && t.points != null ? t.points : award / 1000;
		const before = gameStore.base[id];
		return before && before.status !== 'done' ? taskValueMilli(t, gameStore.settings) / 1000 : 0;
	});
	let editingPoints = $state(false);

	/** Save the typed points (empty clears the override); false if the entry is not a valid number */
	function savePoints(el: HTMLInputElement): boolean {
		// A partial entry such as "-" or "1e" reads as '' too: never treat it as clearing
		if (el.validity.badInput) return false;
		const raw = el.value.trim();
		const n = raw === '' ? null : Math.round(Number(raw));
		if (n !== null && !(Number.isFinite(n) && n >= 0 && n <= 100000)) return false;
		if (n !== (t.points ?? null)) store.edit(id, { points: n });
		return true;
	}

	function pointsKey(e: KeyboardEvent) {
		if (e.isComposing) return;
		const el = e.currentTarget as HTMLInputElement;
		if (e.key === 'Enter') {
			e.preventDefault();
			if (savePoints(el)) editingPoints = false;
		} else if (e.key === 'Escape') {
			e.preventDefault();
			editingPoints = false;
		}
	}

	// Leaving the field (e.g. iOS "Done", which has no Enter key) saves a valid entry; Escape already closed it
	function pointsBlur(e: FocusEvent) {
		if (!editingPoints) return;
		savePoints(e.currentTarget as HTMLInputElement);
		editingPoints = false;
	}

	function commit(e: Event) {
		const v = (e.currentTarget as HTMLInputElement).value.trim();
		if (v && v !== t.title) store.edit(id, { title: v });
	}
</script>

{#if t && !t.deleted_at}
<div class="task task-level" class:top-level={depth === 0} data-sort-id={completed ? undefined : id} style="--d:{depth}">
	<div class="row" class:capsule={depth === 0} data-id={completed ? undefined : id} data-tier={isTop && t.tier ? 'on' : null} style:--tier-color={isTop && t.tier ? taxonomy.tierColor(t.tier) : null} class:done>
		<!-- The fold slot is always present: it holds space even with no subtasks so every title stays left-aligned -->
		{#if kids.length}
			<button class="fold-btn" data-testid="fold" aria-label={hidden ? 'Expand subtasks' : 'Collapse subtasks'} aria-expanded={!hidden} onclick={fold}>
				<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" class:down={!hidden}><path d="m9 6 6 6-6 6" /></svg>
			</button>
		{:else}
			<span class="fold-slot"></span>
		{/if}
		{#snippet ring()}
			<span class="ring">{#if done}<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>{/if}</span>
		{/snippet}
		{#if completed}
			<button class="chk on" data-testid="uncheck" onclick={() => toast.show('Moved back to to-do', store.reopen(id))} aria-label="Uncomplete" title="Uncomplete">
				{@render ring()}
			</button>
		{:else}
			<button class="chk" class:on={done} data-testid="check" onclick={check} aria-label={done ? 'Uncomplete' : 'Complete'}>
				{@render ring()}
			</button>
		{/if}
		{#if t.flag && taxonomy.flag(t.flag)}<span class="flag" title={taxonomy.flagName(t.flag)} style:--flag-color={taxonomy.flagColor(t.flag)}>{taxonomy.flagName(t.flag).slice(0, 1)}</span>{/if}
		<div class="title-field">
			{#if completed}
				<span class="completed-title">{t.title}</span>
			{:else}
				<input data-tid={id} data-testid="title" value={t.title} onkeydown={onkey} onchange={commit} />
			{/if}
		</div>
		{#if gameStore.enabled}
			{#if !isTop}
				<span class="pts sub" data-testid="task-points">+{worth}</span>
			{:else if completed}
				<span class="pts" class:own={t.points != null} data-testid="task-points">{worth}</span>
			{:else if editingPoints}
				<!-- svelte-ignore a11y_autofocus -->
				<input class="pts-input" type="number" inputmode="numeric" min="0" max="100000" step="1" data-testid="task-points-input"
					aria-label="Points for {t.title}" placeholder={String(taskValueMilli({ ...t, points: null }, gameStore.settings) / 1000)}
					value={t.points ?? ''} autofocus onkeydown={pointsKey} onblur={pointsBlur}/>
			{:else}
				<button class="pts" class:own={t.points != null} data-testid="task-points" onclick={() => (editingPoints = true)}
					aria-label="{worth} points, change" title={t.points != null ? 'Points for this task (tap to change)' : 'Default points (tap to change)'}>{worth}</button>
			{/if}
		{/if}
		{#if isTop && t.tier}<span class="tier" style:--tier-color={taxonomy.tierColor(t.tier)}>{taxonomy.tierName(t.tier)}</span>{/if}
		{#if hidden}<span class="count" title="{kids.length} subtasks collapsed">{kids.length}</span>{/if}
		{#if !completed}
			{#if isTop}
				{@const taskHidden = isTaskHidden(id)}
				<button class="icon-btn add" data-testid="hide-task" onclick={() => setTaskHidden(id, !taskHidden)} aria-label={taskHidden ? 'Unhide task' : 'Hide task'} title={taskHidden ? 'Unhide task' : 'Hide task'}>
					<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						{#if taskHidden}
							<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
						{:else}
							<path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-2.2 3.2M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /><path d="m2 2 20 20" />
						{/if}
					</svg>
				</button>
			{/if}
			<button class="icon-btn add" data-testid="add-sub" onclick={() => addChild(false)} aria-label="Add subtask">
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
			</button>
			<button class="grip" use:sortHandle disabled={!sortable} aria-label="Reorder {t.title}" title="Drag to reorder" aria-keyshortcuts="ArrowUp ArrowDown">
				<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="3" r="1.25"/><circle cx="10.5" cy="3" r="1.25"/><circle cx="5.5" cy="8" r="1.25"/><circle cx="10.5" cy="8" r="1.25"/><circle cx="5.5" cy="13" r="1.25"/><circle cx="10.5" cy="13" r="1.25"/></svg>
			</button>
		{/if}
		<button class="icon-btn open" class:always={!!completed} data-testid="open-detail" onclick={() => openTask(id)} aria-label="View details">
			<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6" /></svg>
		</button>
	</div>

	{#if !completed && ui.draft?.parent === id && ui.draft.after === null}
		<Draft depth={depth + 1} />
	{/if}

	{#if !completed && isTop && !done && allKidsDone && !hidden && ui.draft?.parent !== id}
		<div class="hint" data-hint-for={id}>All subtasks are done · <button onclick={check}>Check off the whole thing?</button></div>
	{/if}

	{#if !hidden && kids.length}
		<div>
			{#each kids as k (k.id)}
				<TaskNode id={k.id} depth={depth + 1} sortable={kids.length > 1} {completed} />
			{/each}
		</div>
	{/if}

	<!-- Draft: appended as a subtask of this task / inserted after this task's whole block as a sibling -->
	{#if !completed && ui.draft?.parent === id && ui.draft.after === undefined}
		<Draft depth={depth + 1} />
	{/if}
	{#if !completed && ui.draft?.after === id}
		<Draft {depth} />
	{/if}
</div>
{/if}

<style>
	.row { display: flex; align-items: center; gap: var(--task-gap); min-height: 48px; padding-left: calc(var(--task-inset) + var(--level-indent)); }
	.task { position: relative; transition: opacity .15s ease-out; }
	.task.top-level { padding-block: 3px; }
	.capsule { border-radius: 999px; background: var(--tier-fill, var(--soft)); padding-right: var(--task-inset); }
	.capsule input, .capsule .completed-title { font-weight: 500; }
	.capsule:has(input:focus-visible) { outline: 2px solid var(--tier-accent, var(--line)); outline-offset: -2px; }
	.task:global([data-dragging]) { opacity: .4; }
	.task:global([data-drop])::after { content: ''; position: absolute; z-index: 1; inset-inline: calc(var(--level-indent) + var(--lead)) 0; height: 3px; border-radius: 2px; background: var(--pink-ink); pointer-events: none; }
	.task:global([data-drop='before'])::after { top: -1px; }
	.task:global([data-drop='after'])::after { bottom: -1px; }
	.chk { width: var(--task-check); height: 44px; min-width: 0; display: grid; place-items: center; flex: none; padding: 0; }
	.fold-btn, .fold-slot { width: var(--task-fold); height: 44px; flex: none; display: grid; place-items: center; padding: 0; margin: 0; }
	.fold-btn { color: var(--muted); }
	.fold-btn:hover, .fold-btn:focus-visible { color: var(--tier-ink, var(--ink)); }
	.fold-btn svg { transition: transform .18s; }
	.fold-btn svg.down { transform: rotate(90deg); }
	.count { font-size: 11px; color: var(--muted); background: var(--soft); border-radius: 999px; padding: 2px 7px; flex: none; font-variant-numeric: tabular-nums; }
	@media (max-width: 899px) {
		.row { min-height: 44px; }
		.add { display: none; }
	}
	.ring { width: var(--task-ring); height: var(--task-ring); border-radius: 50%; border: 2px solid var(--ring); display: grid; place-items: center; color: var(--on-pink); transition: background-color .2s, border-color .2s, transform .15s; }
	.chk:active .ring { transform: scale(.85); }
	.chk:hover .ring { border-color: var(--pink); }
	.chk.on .ring { background: var(--pink); border-color: var(--pink); }
	.title-field { flex: 1; min-width: 0; display: grid; align-items: center; min-height: 44px; }
	/* The row tint is derived from the tier color the user picked, so new tiers and recolors follow automatically */
	.row[data-tier] { --tier-fill: color-mix(in srgb, var(--tier-color) 22%, var(--card)); --tier-accent: color-mix(in srgb, var(--tier-color) 55%, var(--card)); --tier-ink: color-mix(in srgb, var(--tier-color) 60%, var(--ink)); }
	input { width: 100%; min-width: 0; height: 44px; border: 0; background: transparent; font-size: 17px; outline: none; }
	.completed-title { padding: 6px 2px; overflow-wrap: anywhere; }
	.done input { color: var(--muted); text-decoration: line-through; }
	.tier { font-size: 10px; font-weight: 600; line-height: 1; padding: 4px 7px; border-radius: 999px; flex: none; background: var(--tier-accent); color: var(--tier-ink); }
	.pts { flex: none; min-width: 26px; height: 22px; padding: 0 7px; border-radius: 999px; font-size: 11px; font-weight: 600; line-height: 22px; text-align: center; font-variant-numeric: tabular-nums; color: var(--muted); border: 1px dashed var(--ring); }
	.pts.own { background: var(--pink); border-color: var(--pink); color: var(--on-pink); }
	.pts.sub { border: 0; padding: 0 4px; font-weight: 500; }
	button.pts:hover, button.pts:focus-visible { border-color: var(--pink-ink); color: var(--ink); }
	button.pts.own:hover, button.pts.own:focus-visible { color: var(--on-pink); }
	input.pts-input { flex: none; text-decoration: none; width: 72px; height: 30px; border: 1px solid var(--ink); border-radius: 999px; background: var(--input-focus); padding: 0 10px; font-size: 14px; text-align: right; }
	.flag { color: var(--pink-ink); font-weight: 700; font-size: 14px; flex: none; }
	.add, .open { background: transparent; opacity: 0; width: 32px; height: 32px; }
	.grip { display: grid; place-items: center; flex: none; width: 28px; height: 44px; padding: 0; color: var(--muted); cursor: grab; touch-action: none; user-select: none; opacity: .45; }
	.grip:disabled { visibility: hidden; }
	.grip:active { cursor: grabbing; }
	.grip:hover, .grip:focus-visible, .row:hover .grip { opacity: 1; }
	.row:hover .add, .row:hover .open, .row:focus-within .add, .row:focus-within .open { opacity: 1; }
	.open.always, .open:focus-visible { opacity: .65; }
	@media (hover: none) { .add, .open { opacity: .6; } .grip { opacity: .75; } }
	@media (max-width: 899px) {
		.open { width: 26px; }
		.grip { width: 36px; }
		input { font-size: 16px; }
	}
	.hint { font-size: 13px; color: var(--muted); margin: 0 0 4px calc(var(--level-indent) + var(--lead)); }
	.hint button { color: var(--pink-ink); font-weight: 500; text-decoration: underline; }
</style>
