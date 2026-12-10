<script lang="ts">
	import { errorText } from '#lib/api.ts';
	import { compareTagNames, matchesTag, time, type Tag, type TagUsage } from './client.ts';
	let {tags,usage,selected,change,created,offline=false,busy=$bindable(false)}: {tags:Tag[]; usage?:TagUsage; selected:string[]; change:(ids:string[])=>void; created:(t:Tag)=>void; offline?:boolean; busy?:boolean}=$props();
	let name=$state(''), error=$state('');
	const query=$derived(name.trim().toLowerCase());
	const sorted=$derived([...tags].sort((a,b) => (usage?.[b.id] ?? 0) - (usage?.[a.id] ?? 0) || compareTagNames(a,b)));
	const available=$derived(sorted.filter(tag => !tag.archived && !selected.includes(tag.id) && matchesTag(tag,query)));
	const choices=$derived([...sorted.filter(tag => selected.includes(tag.id)), ...(query ? available : available.slice(0,8))]);
	function toggle(id:string) { change(selected.includes(id)?selected.filter((v)=>v!==id):[...selected,id]); }
	async function add() {
		if (!query || busy) return;
		const existing = sorted.find(tag => !tag.archived && tag.name.toLowerCase() === query);
		if (existing) { if (!selected.includes(existing.id)) toggle(existing.id); name = error = ''; return; }
		if (offline) return;
		busy=true; error='';
		try {
			const tag=await time.tag(name.trim());
			created(tag); if (!selected.includes(tag.id)) toggle(tag.id); name='';
		} catch(e) { error=errorText(e); } finally { busy=false; }
	}
</script>
<fieldset><legend>Tags</legend>
	<div class="tags">{#each choices as t (t.id)}<button type="button" aria-pressed={selected.includes(t.id)} onclick={() => { toggle(t.id); name = error = ''; }}>{t.name}</button>{/each}</div>
	<form onsubmit={(e)=>{e.preventDefault();void add();}}><input type="search" aria-label="Search or add tag" placeholder="Search or add tag" maxlength="80" bind:value={name}/><button class="add tap" aria-label="Add tag" title="Add tag" disabled={!query || busy || (offline && !available.some(tag => tag.name.toLowerCase() === query))}>
		<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
	</button></form>
	{#if error}<small role="alert">{error}</small>{/if}
</fieldset>
<style>
	fieldset { min-width:0; border:0; margin:0; padding:0; } legend { font-size:13px; color:var(--muted); margin-bottom:6px; padding:0; }
	form,.tags { display:flex; flex-wrap:wrap; gap:6px; } form { margin-top:4px; }
	button,input { padding:6px 12px; min-height:40px; border:1px solid var(--line); border-radius:999px; font-size:16px; }
	.tags button { max-width:100%; overflow-wrap:anywhere; font-size:14px; transition:background-color var(--dur-fast),color var(--dur-fast); }
	input { flex:1; min-width:0; border-radius:var(--r-sm); background:var(--soft); }
	input:focus-visible { background:var(--card); outline:1px solid var(--ink); border-color:var(--ink); }
	[aria-pressed=true] { background:var(--ink); color:var(--on-ink); border-color:var(--ink); }
	.add { width:42px; height:42px; padding:0; border:0; display:grid; place-items:center; background:var(--pink); color:var(--on-pink); } .add:disabled {opacity:.4;}
</style>
