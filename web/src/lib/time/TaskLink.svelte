<script lang="ts">
	import PixelIcon from '#lib/PixelIcon.svelte';
	import { tick } from 'svelte';
	import type { Task } from '#lib/api.ts';
	import { store } from '#lib/store.svelte.ts';
	import { openTask } from '#lib/task-sheet.ts';
	import type { Category } from './client.ts';

	let { value, change, showDetails = false, category = null }: {
		value: string | null; change: (task: Task | null) => void; showDetails?: boolean;
		/** Limits the list to tasks in this category: its task tier, or tasks with no tier for 'Untiered'. Other categories list every task */
		category?: Category | null;
	} = $props();
	let expanded = $state(false), query = $state(''), limit = $state(24);
	let search = $state<HTMLInputElement>(), trigger = $state<HTMLButtonElement>();
	const resultsId = $props.id();
	const status = { doing: 'In progress', todo: 'To do', delayed: 'Delayed', done: 'Done', cancelled: 'Cancelled' };
	const order = Object.keys(status);
	const linked = $derived(value ? store.tasks[value] : null);
	const options = $derived.by(() => {
		if (!expanded) return [];
		return [...store.live].sort((a,b) => order.indexOf(a.status) - order.indexOf(b.status) || b.updated_at.localeCompare(a.updated_at))
			.map(task => {
				const seen = new Set([task.id]);
				const parents: string[] = [];
				// Subtasks usually carry no tier of their own: they belong to the nearest ancestor's tier
				let tier = task.tier;
				let parent = task.parent_id;
				while (parent && !seen.has(parent)) {
					const ancestor = store.tasks[parent];
					if (!ancestor) break;
					seen.add(parent);
					parents.unshift(ancestor.title);
					tier ??= ancestor.tier;
					parent = ancestor.parent_id;
				}
				return { task, path: parents.join(' / '), tier };
			})
			.filter(({ tier }) => wanted === undefined || tier === wanted);
	});
	// The tier to keep: a number, null for untiered tasks, undefined for no filter
	const wanted = $derived(category?.tier ?? (category?.id === 'untiered' ? null : undefined));
	const results = $derived(options.filter(({ task, path }) => `${path} ${task.title}`.toLowerCase().includes(query.trim().toLowerCase())));

	async function toggle() {
		expanded = !expanded;
		if (!expanded) return;
		query = '';
		limit = 24;
		await tick();
		search?.focus();
	}
	async function select(task: Task) {
		change(task);
		expanded = false;
		await tick();
		trigger?.focus();
	}
</script>

<div class="task-link" role="group" aria-label="Linked task">
	<div class="controls">
		<button type="button" class="trigger" bind:this={trigger} aria-expanded={expanded} aria-controls={expanded ? resultsId : undefined} onclick={toggle}>
			<span>{value ? 'Change linked task' : 'Linked task'}</span>
			<PixelIcon name="chevron-down" size={16} />
		</button>
		{#if value}<button type="button" class="clear" onclick={() => change(null)}>Unlink</button>{/if}
	</div>
	{#if value}
		{#if showDetails && linked && !linked.deleted_at}
			<button type="button" class="linked detail" title="Open linked task" onclick={() => openTask(linked.id)}>{linked.title} <span aria-hidden="true">›</span></button>
		{:else}<span class="linked">{linked?.title ?? 'Task unavailable'}{linked?.deleted_at ? ' (deleted)' : ''}</span>{/if}
	{/if}
	{#if expanded}
		<div class="picker" id={resultsId}>
			<input type="search" aria-label="Search tasks" placeholder="Search tasks or parent tasks" bind:this={search} bind:value={query} oninput={() => limit = 24}/>
			<div class="results">
				{#each results.slice(0,limit) as {task,path} (task.id)}
					<button type="button" class="option" aria-pressed={value === task.id} onclick={() => select(task)}>
						<span><strong>{task.title}</strong>{#if path}<small>{path}</small>{/if}</span><small>{status[task.status]}</small>
					</button>
				{:else}<p class="label">{query.trim() ? 'No matching tasks' : wanted !== undefined ? 'No tasks in ' + category!.name : 'No tasks to link yet'}</p>{/each}
				{#if results.length > limit}<button type="button" class="btn ghost sm more" onclick={() => limit += 24}>Show more tasks</button>{/if}
			</div>
		</div>
	{/if}
</div>

<style>
	.task-link, .picker { display: grid; grid-template-columns: minmax(0,1fr); gap: 6px; }
	.controls { display: flex; flex-wrap: wrap; gap: 8px; }
	.trigger, .clear { min-height: 40px; padding: 4px 12px; --px: 1px; --fill: transparent; --frame: transparent; border: var(--px) solid transparent; background: var(--pxr); font-size: 14px; }
	.trigger { display: flex; align-items: center; gap: 6px; --fill: var(--pink-soft); --frame: var(--pink-line); color: var(--pink-ink); }
	.trigger[aria-expanded=true] :global(svg) { transform: rotate(180deg); }
	.clear { color: var(--muted); }
	.linked { color: var(--pink-ink); font-size: 14px; overflow-wrap: anywhere; word-break: break-word; }
	.detail { justify-self: start; text-align: start; min-height: 40px; text-decoration: underline; text-underline-offset: 3px; }
	input { width: 100%; min-height: 44px; padding: 6px 12px; --fill: var(--soft); background: var(--pxr); --px: 1px; --frame: var(--line); border: var(--px) solid transparent; color: var(--ink); font-size: 16px; }
	.results { max-height: min(265px, 38dvh); overflow: auto; border: 1px solid var(--line); border-radius: var(--r-sm); }
	.option { display: grid; grid-template-columns: minmax(0,1fr) auto; align-items: center; gap: 8px; width: 100%; min-height: 44px; padding: 7px 10px; text-align: start; border-bottom: 1px solid var(--line); }
	.option:last-child { border-bottom: 0; }
	.option:hover, .option[aria-pressed=true] { background: var(--pink-soft); }
	strong, small { display: block; overflow-wrap: anywhere; }
	strong { font-weight: 500; }
	small { color: var(--muted); font-size: 12px; }
	.label, .more { margin: 8px; }
</style>
