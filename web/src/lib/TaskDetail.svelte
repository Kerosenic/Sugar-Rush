<script lang="ts">
	// Task detail content: parent chain, status, tier / flags, subtasks, timestamps. Shared by the sheet and the standalone page.
	import { store } from './store.svelte.ts';
	import { taxonomy } from './taxonomy.svelte.ts';
	import { toast } from './toast.svelte.ts';
	import { isTaskHidden, setTaskHidden } from './ui.svelte.ts';
	import { favorites } from './favorites.svelte.ts';
	import { onMount } from 'svelte';
	import { dayOf } from './stats.ts';

	let { id, open, removed }: { id: string; open: (id: string) => void; removed: () => void } = $props();
	const t = $derived(store.tasks[id]);

	const chain = $derived.by(() => {
		const out = [];
		let p = t?.parent_id ? store.tasks[t.parent_id] : null;
		while (p) {
			out.unshift(p);
			p = p.parent_id ? store.tasks[p.parent_id] : null;
		}
		return out;
	});

	// Rainbow jar: only a main task completed today (a candy in today's jar) can be remembered forever
	const remembered = $derived(favorites.has(id));
	const canRemember = $derived(!!t && !t.parent_id && t.status === 'done' && !!t.completed_at && dayOf(t.completed_at) === dayOf(new Date().toISOString()));
	let remembering = $state(false);
	// Pick up favorites added on another device before showing the button (cheap, only for today's done main tasks)
	onMount(() => {
		if (canRemember) void favorites.refresh();
	});
	async function remember() {
		remembering = true;
		if (await favorites.add(id)) toast.show('Added to the rainbow jar');
		remembering = false;
	}

	const kids = $derived(store.children(id));
	let newKid = $state('');
	function addKid() {
		if (store.add(newKid, id)) newKid = '';
	}
	const full = (iso: string | null) => (iso ? new Date(iso).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '—');
	const STATUS: [string, string][] = [['todo', 'To do'], ['doing', 'In progress'], ['done', 'Done'], ['cancelled', 'Cancelled'], ['delayed', 'Delayed']];

	function setStatus(v: string) {
		if (v === t.status) return;
		if (v === 'done') {
			toast.show(t.parent_id ? 'Completed' : 'Added to the candy jar 🍬', store.complete(id));
			return;
		}
		store.edit(id, { status: v as never, completed_at: null });
	}
	function del() {
		toast.show('Deleted', store.remove(id));
		removed();
	}
	function rename(e: Event) {
		const v = (e.currentTarget as HTMLTextAreaElement).value.trim();
		if (v && v !== t.title) store.edit(id, { title: v });
		else (e.currentTarget as HTMLTextAreaElement).value = t.title;
	}
</script>

{#if t}
	<div class="detail">
		{#if chain.length}
			<nav class="chain" aria-label="Parent tasks">
				{#each chain as c, i (c.id)}
					{#if i > 0}<span aria-hidden="true">›</span>{/if}
					<button onclick={() => open(c.id)}>{c.title}</button>
				{/each}
			</nav>
		{/if}

		{#if remembered}
			<div class="rainbow-btn on" data-testid="remembered">Remembered ✓</div>
		{:else if canRemember}
			<button class="rainbow-btn" data-testid="remember" disabled={favorites.full || remembering} onclick={remember}>
				{favorites.full ? `Rainbow jar is full (${favorites.max}). Remove one first` : 'Remember forever'}
			</button>
		{/if}

		<textarea class="title" aria-label="Task title" rows="1" value={t.title} onchange={rename}
			onkeydown={(e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.currentTarget.blur(); } }}></textarea>

		<section>
			<span class="label">Status</span>
			<div class="chips">
				{#each STATUS as [v, label]}
					<button class="chip" class:on={t.status === v} class:done={v === 'done'} aria-pressed={t.status === v} onclick={() => setStatus(v)}>{label}</button>
				{/each}
			</div>
		</section>

		<section>
			<span class="label">Tier and flags</span>
			{#if taxonomy.tiers.length}
				<div class="chips" role="group" aria-label="Tier">
					{#each taxonomy.tiers as tier (tier.id)}
						<button class="chip tier" class:on={t.tier === tier.id} aria-pressed={t.tier === tier.id} style:--chip={tier.color} onclick={() => store.edit(id, { tier: t.tier === tier.id ? null : tier.id })}>{tier.name}</button>
					{/each}
				</div>
			{:else}
				<p class="label">No tiers yet. Add some in Settings.</p>
			{/if}
			{#if taxonomy.flags.length}
				<div class="chips" role="group" aria-label="Flag">
					{#each taxonomy.flags as flag (flag.id)}
						<button class="chip flag" class:on={t.flag === flag.id} aria-pressed={t.flag === flag.id} style:--chip={flag.color} onclick={() => store.edit(id, { flag: t.flag === flag.id ? null : flag.id })}>{flag.name}</button>
					{/each}
				</div>
			{:else}
				<p class="label">No flags yet. Add some in Settings.</p>
			{/if}
		</section>

		<section>
			<span class="label">Subtasks {kids.length || ''}</span>
			{#each kids as k (k.id)}
				<div class="kid">
					<button class="tick" class:on={k.status === 'done'} aria-label={k.status === 'done' ? 'Uncomplete' : 'Complete'} onclick={() => store.toggle(k.id)}>
						{#if k.status === 'done'}<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>{/if}
					</button>
					<button class="kid-open" onclick={() => open(k.id)}>
						<span class="tt" class:struck={k.status === 'done'}>{k.title}</span>
						{#if store.children(k.id).length}<span class="label">{store.children(k.id).length} subtasks</span>{/if}
						<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6" /></svg>
					</button>
				</div>
			{/each}
			<div class="addrow">
				<input bind:value={newKid} placeholder="Add a subtask…" enterkeyhint="done" onkeydown={(e) => e.key === 'Enter' && !e.isComposing && addKid()} />
				<button class="addbtn tap" disabled={!newKid.trim()} onclick={addKid} aria-label="Add subtask">
					<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
				</button>
			</div>
		</section>

		<footer>
			<div class="times">
				<span>Created {full(t.created_at)}</span>
				{#if t.completed_at}<span>Completed {full(t.completed_at)}</span>{/if}
			</div>
			{#if !t.parent_id}
				<button class="hide" data-testid="detail-hide" onclick={() => setTaskHidden(id, !isTaskHidden(id))}>{isTaskHidden(id) ? 'Unhide in list' : 'Hide in list'}</button>
			{/if}
			<button class="danger" onclick={del}>Delete task</button>
		</footer>
	</div>
{:else}
	<div class="missing">
		<strong>Task not found</strong>
		<span class="label">It may have been deleted, or is still syncing.</span>
	</div>
{/if}

<style>
	.detail { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; }
	section { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
	.chain { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; font-size: 13px; color: var(--muted); margin-bottom: -10px; }
	.chain button { max-width: 100%; overflow-wrap: anywhere; text-align: start; color: var(--muted); padding: 4px 2px; text-decoration: underline; text-underline-offset: 3px; }
	.title { width: 100%; field-sizing: content; min-height: 44px; resize: none; border: 1px solid transparent; border-radius: var(--r-sm); background: transparent; padding: 6px 8px; margin: 0 -8px; font-size: 20px; font-weight: 500; line-height: 1.4; outline: none; overflow-wrap: anywhere; }
	.title:hover { background: var(--soft); }
	.title:focus { background: var(--soft); border-color: var(--line); }
	.chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
	.chip { height: 40px; padding: 0 16px; border-radius: 999px; background: var(--card); border: 1px solid var(--line); font-size: 14px; color: var(--muted); transition: color var(--dur-fast), background-color var(--dur-fast), border-color var(--dur-fast); }
	.chip.on { background: var(--ink); border-color: var(--ink); color: var(--on-ink); }
	.chip.done.on { background: var(--pink); border-color: var(--pink); color: var(--on-pink); }
	.chip.tier, .chip.flag { display: inline-flex; align-items: center; gap: 6px; }
	.chip.tier::before, .chip.flag::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: var(--chip); flex: none; }
	.chip.tier.on, .chip.flag.on { background: var(--chip); border-color: var(--chip); color: #1d1f22; }
	.chip.tier.on::before, .chip.flag.on::before { display: none; }
	.kid { display: flex; align-items: center; gap: 4px; min-height: 46px; border-bottom: 1px solid var(--line); }
	.tick { width: 36px; height: 44px; display: grid; place-items: center; flex: none; }
	.tick::before { content: ''; grid-area: 1 / 1; width: 20px; height: 20px; border-radius: 50%; border: 2px solid var(--ring); box-sizing: border-box; transition: background-color var(--dur-fast), border-color var(--dur-fast); }
	.tick svg { grid-area: 1 / 1; z-index: 1; }
	.tick.on::before { background: var(--pink); border-color: var(--pink); }
	.tick.on { color: var(--on-pink); }
	.kid-open { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; min-height: 44px; text-align: left; color: var(--ink); }
	.kid-open svg { color: var(--muted); flex: none; }
	.tt { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.struck { color: var(--muted); text-decoration: line-through; }
	.addrow { display: flex; gap: 8px; padding-top: 4px; }
	.addrow input { flex: 1; min-width: 0; height: 42px; border-radius: var(--r-sm); border: 1px solid var(--line); background: var(--soft); padding: 0 12px; font-size: 16px; outline: none; }
	.addrow input:focus { border-color: var(--ink); background: var(--card); }
	.addbtn { width: 42px; height: 42px; border-radius: 50%; background: var(--pink); color: var(--on-pink); display: grid; place-items: center; flex: none; }
	.addbtn:disabled { opacity: .4; }
	footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding-top: 4px; border-top: 1px solid var(--line); }
	.times { display: grid; gap: 2px; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
	.hide { min-height: 44px; padding: 0 4px; margin-left: auto; color: var(--muted); font-size: 14px; }
	.danger { min-height: 44px; padding: 0 4px; color: var(--danger); font-size: 14px; }
	.rainbow-btn {
		justify-self: start; min-height: 40px; padding: 0 16px; border-radius: 999px; font-size: 14px; font-weight: 500; color: #3b3346;
		display: inline-flex; align-items: center;
		background: linear-gradient(110deg, #ffd1dc, #ffe5c4, #fffac8, #d4f8d4, #c9f1ff, #d7d4ff, #f6d1ff);
		box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.6);
	}
	.rainbow-btn:disabled { opacity: .55; }
	.rainbow-btn.on { opacity: .9; }
	.missing { display: grid; gap: 6px; padding: 12px 0; }
	@media (hover: hover) { .kid-open:hover .tt { text-decoration: underline; text-underline-offset: 3px; } }
</style>
