<script lang="ts">
	// One pixel-art icon from pixel-icons.ts, drawn in currentColor with crisp (non-antialiased) edges
	import { GRID, iconPath, type IconName } from './pixel-icons.ts';

	let { name, size = 20, class: cls = '' }: { name: IconName; size?: number; class?: string } = $props();
</script>

<svg class="px-icon {cls}" viewBox="0 0 {GRID} {GRID}" width={size} height={size} fill="currentColor" shape-rendering="crispEdges" aria-hidden="true"><path d={iconPath(name)} /></svg>

<style>
	.px-icon { display: block; flex: none; }
</style>
