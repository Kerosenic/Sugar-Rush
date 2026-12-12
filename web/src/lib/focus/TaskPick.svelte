<script lang="ts">
	// Task picker for the timer: open top-level tasks, in tier order. The run's time goes to the task and its tier.
	import { store } from '#lib/store.svelte.ts';
	import { taxonomy } from '#lib/taxonomy.svelte.ts';
	let { selected, disabled = false, select }: { selected: string | null; disabled?: boolean; select: (id: string | null) => void } = $props();

	const open = $derived(Object.values(store.tasks)
		.filter((t) => !t.parent_id && !t.deleted_at && t.status !== 'done' && t.status !== 'cancelled')
		.sort((a, b) => taxonomy.rank(a.tier) - taxonomy.rank(b.tier) || a.pos - b.pos));
	// A picked task that was closed or deleted is no longer offered: show it as none
	const value = $derived(selected && open.some((t) => t.id === selected) ? selected : '');
</script>

<label class="pick">
	<span class="label">Task</span>
	<select data-testid="timer-task" {disabled} {value} onchange={(e) => select(e.currentTarget.value || null)}>
		<option value="">No task</option>
		{#each open as t (t.id)}
			<option value={t.id}>{t.tier !== null ? taxonomy.tierName(t.tier) + ' · ' : ''}{t.title}</option>
		{/each}
	</select>
</label>

<style>
	.pick { display: flex; align-items: center; gap: 10px; min-width: 0; }
	.pick .label { font-size: 13px; color: var(--muted); flex: none; }
	select { flex: 1; min-width: 0; min-height: 40px; --px: 1px; --frame: var(--line); border: var(--px) solid transparent; --fill: var(--soft); background: var(--pxr); padding: 0 10px; font: inherit; font-size: 15px; color: var(--ink); }
	select:disabled { opacity: .4; }
</style>
