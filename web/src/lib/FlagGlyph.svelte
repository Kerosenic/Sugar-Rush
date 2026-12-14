<script lang="ts">
	// Symbol for a flag: the built-in flags get pixel icons (star, exclamation mark); custom flags show their first letter
	import PixelIcon from './PixelIcon.svelte';
	import type { IconName } from './pixel-icons.ts';
	import { taxonomy } from './taxonomy.svelte.ts';

	let { id, size = 14 }: { id: string; size?: number } = $props();

	const ICONS: Record<string, IconName> = { star: 'star', important: 'bang' };
	const icon = $derived(ICONS[id]);
</script>

{#if icon}
	<PixelIcon name={icon} {size} />
{:else}
	<span class="letter" style:font-size="{size}px">{taxonomy.flagName(id).slice(0, 1)}</span>
{/if}

<style>
	.letter { font-weight: 700; line-height: 1; }
</style>
