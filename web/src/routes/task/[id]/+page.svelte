<script lang="ts">
	// Standalone detail page when a link is opened directly; in-app taps open the sheet instead (see lib/task-sheet.ts)
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import TaskDetail from '#lib/TaskDetail.svelte';

	const id = $derived(page.params.id ?? '');
	const back = () => (window.history.length > 1 ? window.history.back() : goto('/'));
</script>

<div class="stack page">
	<header><button class="back label" onclick={back}>← Back</button></header>
	<div class="card">
		{#key id}<TaskDetail {id} open={(next) => goto('/task/' + next)} removed={() => goto('/')} />{/key}
	</div>
</div>

<style>
	.back { min-height: 44px; }
</style>
