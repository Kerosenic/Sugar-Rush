<script lang="ts" module>
	// Legend dot for the subtask count (the candies themselves use a lighter shade of their tier color)
	export const SUBTASK_COLOR = '#d5d8dd';
</script>

<script lang="ts">
	// Candy jar physics: matter-js rigid bodies; candies drop in one at a time, stack up, and the render loop stops once settled
	// Performance: cache the settled layout (reused on the next visit, no re-simulation); pause while the canvas is off-screen or the page is hidden
	import Matter from 'matter-js';
	import { onMount, untrack } from 'svelte';
	import type { Candy } from './api.ts';
	import { taxonomy } from './taxonomy.svelte.ts';

	let { candies, onclick, rainbow = false, layoutKey = 'candy-jar-layout', fitAll = false, label = 'Candy jar' }: {
		candies: Candy[];
		onclick?: (id: string) => void;
		/** Rainbow (favorites) jar: pastel rainbow lid */
		rainbow?: boolean;
		/** localStorage key for the settled layout, one per jar */
		layoutKey?: string;
		/** Shrink every candy so the whole list fits, instead of dropping the oldest */
		fitAll?: boolean;
		label?: string;
	} = $props();

	const W = 240;
	const H = 300;
	// Jar capacity as a total candy area budget (about 80 plain main-task candies), so small subtask candies take less room
	const AREA_BUDGET = 80 * Math.PI * 8.5 ** 2;

	/** Blend a #rgb / #rrggbb color toward white; other formats pass through unchanged */
	const lighten = (color: string, amount = 0.5) => {
		const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
		if (!m) return color;
		const hex = m[1].length === 3 ? [...m[1]].map((ch) => ch + ch).join('') : m[1];
		return '#' + [0, 2, 4].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) + (255 - parseInt(hex.slice(i, i + 2), 16)) * amount).toString(16).padStart(2, '0')).join('');
	};
	// Subtask candies: a lighter shade of their parent task's tier color
	const colorOf = (c?: Candy) => {
		const base = taxonomy.tierColor(c?.tier ?? null);
		return c?.sub ? lighten(base) : base;
	};

	/** Main candies grow with their subtask count; subtask candies are small */
	const baseRadius = (c: Candy) => (c.sub ? 5 : 8.5 + Math.min(c.subs, 5) * 1.7);
	const areaOf = (list: Candy[]) => list.reduce((a, c) => a + Math.PI * baseRadius(c) ** 2, 0);

	/** Newest candies first, until the jar's area budget is used up */
	function fill(list: Candy[]) {
		const out: Candy[] = [];
		let area = 0;
		for (const c of list) {
			area += Math.PI * baseRadius(c) ** 2;
			if (area > AREA_BUDGET) break;
			out.push(c);
		}
		return out;
	}

	// Initial snapshot; later changes to `candies` are reconciled into the running world (new ones drop in, removed ones leave)
	// without rebuilding it, so the existing pile does not re-drop. fitAll jars are remounted by the page with a {#key} instead
	// svelte-ignore state_referenced_locally
	const alive = $state(fitAll ? [...candies] : fill(candies));
	// svelte-ignore state_referenced_locally
	const scale = fitAll ? Math.min(1, Math.sqrt(AREA_BUDGET / Math.max(1, areaOf(alive)))) : 1;
	const radius = (c: Candy) => baseRadius(c) * scale;

	let canvas: HTMLCanvasElement;
	let hovered = $state<string | null>(null);
	const bodies = new Map<number, Candy>();
	/** Set once the physics world exists: merges a new candy list into it */
	let reconcile: ((next: Candy[]) => void) | null = null;
	let shaker: (() => void) | null = null;
	let shaking = $state(false);

	/** Just for fun: toss every candy up and let the pile settle again */
	export function shake() {
		if (!shaker) return;
		shaking = false;
		requestAnimationFrame(() => (shaking = true)); // restart the wobble even if one is already playing
		shaker();
	}

	// Jar geometry (world coordinates): body 42~198 x 54~282, neck 78~162 x 18~54
	const geo = { body: { x: 42, y: 54, w: 156, h: 228, r: 18 }, neck: { x: 78, y: 18, w: 84, h: 36 }, lid: { x: 70, y: 6, w: 100, h: 15 } };
	/** Underside of the lid collider; candies spawn just below it */
	const LID_BOTTOM = 18;

	/** Cache key: a changed candy set means the old layout is not reused */
	// v2: layouts saved before the speed limit may hold candies that fell out of the jar
	// v3: layouts saved before the neck walls may hold candies resting on the shoulders, outside the glass
	const keyOf = () => 'v3|' + alive.map((c) => c.id + ':' + Math.round(radius(c))).join(',');

	const RAINBOW = ['#ffb3c7', '#ffd6a5', '#fdffb6', '#caffbf', '#9bf6ff', '#a0c4ff', '#bdb2ff', '#ffc6ff'];

	// The jar's glass, outline and hover colors follow the light/dark theme (taken from the CSS variables in app.css)
	const ink = { glass: '#f7f8f9', line: '#e8eaed', lid: '#ffb3d9', hover: '#1d1f22' };
	function readInk() {
		const css = getComputedStyle(document.documentElement);
		const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
		ink.glass = v('--jar-glass', ink.glass);
		ink.line = v('--jar-line', ink.line);
		ink.lid = v('--pink', ink.lid);
		ink.hover = v('--ink', ink.hover);
	}

	function drawJar(ctx: CanvasRenderingContext2D) {
		const { body, neck, lid } = geo;
		ctx.beginPath();
		ctx.roundRect(body.x, body.y, body.w, body.h, [4, 4, body.r, body.r]);
		ctx.fillStyle = ink.glass;
		ctx.fill();
		ctx.strokeStyle = ink.line;
		ctx.lineWidth = 3;
		ctx.stroke();
		ctx.beginPath();
		ctx.roundRect(neck.x, neck.y, neck.w, neck.h, 3);
		ctx.fillStyle = ink.glass;
		ctx.fill();
		ctx.stroke();
		ctx.beginPath();
		ctx.roundRect(lid.x, lid.y, lid.w, lid.h, 7);
		if (rainbow) {
			// Pastel rainbow bands across the lid
			const g = ctx.createLinearGradient(lid.x, 0, lid.x + lid.w, 0);
			RAINBOW.forEach((col, i) => g.addColorStop(i / (RAINBOW.length - 1), col));
			ctx.fillStyle = g;
		} else ctx.fillStyle = ink.lid;
		ctx.fill();
	}

	onMount(() => {
		const ctx = canvas.getContext('2d', { alpha: true })!;
		readInk();
		const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		let cssW = 280;

		const fit = () => {
			cssW = canvas.clientWidth || 280;
			const cssH = (cssW * H) / W;
			canvas.width = Math.round(cssW * dpr);
			canvas.height = Math.round(cssH * dpr);
			canvas.style.height = cssH + 'px';
			ctx.setTransform((cssW * dpr) / W, 0, 0, (cssW * dpr) / W, 0, 0);
		};
		fit();

		const engine = Matter.Engine.create({ gravity: { x: 0, y: 1, scale: 0.001 }, enableSleeping: true });
		const { body, neck } = geo;

		Matter.Composite.add(engine.world, [
			Matter.Bodies.rectangle(W / 2, body.y + body.h - 4, body.w - 4, 10, { isStatic: true }),
			Matter.Bodies.rectangle(body.x + 3, body.y + body.h / 2, 8, body.h, { isStatic: true }),
			Matter.Bodies.rectangle(body.x + body.w - 3, body.y + body.h / 2, 8, body.h, { isStatic: true }),
			Matter.Bodies.rectangle((neck.x + body.x) / 2, (neck.y + neck.h + body.y) / 2, 52, 8, { isStatic: true, angle: Math.atan2(body.y - (neck.y + neck.h), body.x - neck.x) + Math.PI }),
			Matter.Bodies.rectangle((neck.x + neck.w + body.x + body.w) / 2, (neck.y + neck.h + body.y) / 2, 52, 8, { isStatic: true, angle: Math.atan2(body.y - (neck.y + neck.h), body.x + body.w - (neck.x + neck.w)) }),
			// Neck walls and lid: without them a candy could land on top of a shoulder (outside the glass, where it is
			// clipped from view) or roll off it and fall down the outside of the jar
			Matter.Bodies.rectangle(neck.x + 4, (geo.lid.y + body.y) / 2, 8, body.y - geo.lid.y, { isStatic: true }),
			Matter.Bodies.rectangle(neck.x + neck.w - 4, (geo.lid.y + body.y) / 2, 8, body.y - geo.lid.y, { isStatic: true }),
			Matter.Bodies.rectangle(W / 2, LID_BOTTOM - 6, geo.lid.w, 12, { isStatic: true })
		]);

		// Candies still waiting to drop, and the body of every candy already in the world
		const pending: Candy[] = [...alive];
		const bodyOf = new Map<string, Matter.Body>();
		let raf = 0;
		let quiet = 0;
		let settleFrames = 0;
		let lastSig = 0;
		let running = false;
		let destroyed = false;
		let visible = true;

		const paint = () => {
			ctx.clearRect(0, 0, W, H);
			drawJar(ctx);
			ctx.save();
			ctx.beginPath();
			ctx.rect(body.x + 6, body.y + 2, body.w - 12, body.h - 4);
			// The neck interior too, so candies that pile up into it (or are still dropping) stay visible
			ctx.rect(neck.x + 8, LID_BOTTOM, neck.w - 16, body.y + 2 - LID_BOTTOM);
			ctx.clip();
			for (const b of Matter.Composite.allBodies(engine.world)) {
				if (b.isStatic) continue;
				const c = bodies.get(b.id);
				ctx.beginPath();
				ctx.arc(b.position.x, b.position.y, (b as Matter.Body & { circleRadius: number }).circleRadius, 0, Math.PI * 2);
				ctx.fillStyle = hovered && c?.id === hovered ? ink.hover : colorOf(c);
				ctx.fill();
			}
			ctx.restore();
			ctx.beginPath();
			ctx.roundRect(body.x, body.y, body.w, body.h, [4, 4, body.r, body.r]);
			ctx.strokeStyle = ink.line;
			ctx.lineWidth = 3;
			ctx.stroke();
		};

		const spawn = (x?: number, y?: number) => {
			const c = pending.shift();
			if (!c) return false;
			// Drop point fully inside the neck walls (interior neck.x+8 .. neck.x+neck.w-8), so a big candy cannot clip a shoulder
			const r = radius(c);
			const span = Math.max(0, neck.w - 16 - 2 * (r + 1));
			const b = Matter.Bodies.circle(x ?? neck.x + 8 + r + 1 + Math.random() * span, y ?? LID_BOTTOM + r + 1, r, {
				restitution: 0.05, // little bounce so it stacks faster
				friction: 0.14, // spheres keep rolling forever in a jar, so give them plenty of friction
				frictionAir: 0.02,
				density: 0.0018,
				sleepThreshold: 30
			} as Matter.IChamferableBodyDefinition);
			bodies.set(b.id, c);
			bodyOf.set(c.id, b);
			Matter.Composite.add(engine.world, b);
			return true;
		};

		// Speed limit per step: a small candy (radius 5) falling ~12 units per step used to tunnel through the
		// 8~10 unit walls and vanish from the jar. At 4 units per step it can never skip past a wall
		const MAX_SPEED = 4;
		const capSpeed = () => {
			for (const b of bodyOf.values()) {
				const v = b.velocity;
				const s = Math.hypot(v.x, v.y);
				if (s > MAX_SPEED) Matter.Body.setVelocity(b, { x: (v.x / s) * MAX_SPEED, y: (v.y / s) * MAX_SPEED });
			}
		};

		/** Safety net: a candy that somehow ended up outside the glass is taken out and dropped back in through the neck */
		const rescue = () => {
			for (const [id, b] of bodyOf) {
				const { x, y } = b.position;
				const inBody = x > body.x && x < body.x + body.w && y > body.y && y < body.y + body.h;
				const inNeck = x > neck.x && x < neck.x + neck.w && y > LID_BOTTOM && y <= body.y;
				if (inBody || inNeck) continue;
				const c = bodies.get(b.id);
				Matter.Composite.remove(engine.world, b);
				bodies.delete(b.id);
				bodyOf.delete(id);
				if (c) pending.push(c);
			}
		};

		const saveLayout = () => {
			try {
				// Saved in `alive` order so a restore can place each candy back by index
				const list = alive.map((c) => bodyOf.get(c.id));
				if (list.some((b) => !b)) return;
				const pos = list.map((b) => [Math.round(b!.position.x * 10) / 10, Math.round(b!.position.y * 10) / 10]);
				localStorage.setItem(layoutKey, JSON.stringify({ key: keyOf(), pos }));
			} catch {
				// Fine if it cannot be stored, next time just re-runs the physics
			}
		};

		// Cache hit and unchanged candies: place them directly without simulating
		let restored = false;
		try {
			const raw = localStorage.getItem(layoutKey);
			if (raw) {
				const { key, pos } = JSON.parse(raw) as { key: string; pos: [number, number][] };
				if (key === keyOf() && pos.length === alive.length) {
					for (const [x, y] of pos) spawn(x, y);
					restored = true;
				}
			}
		} catch {
			restored = false;
		}

		const step = () => {
			if (!running) return;
			if (!visible) {
				raf = requestAnimationFrame(step);
				return;
			}
			// At most 2 candies per frame, so even many candies land quickly (all in within about a second)
			for (let k = 0; k < 2 && pending.length; k++) if (Math.random() < 0.75) spawn();
			capSpeed();
			Matter.Engine.update(engine, 1000 / 60);
			rescue();
			paint();
			// Detect rest by 'overall displacement stops changing': watching speed alone never settles while the pile jitters,
			// which keeps the loop running forever and the layout uncached
			const bodies2 = Matter.Composite.allBodies(engine.world);
			let sig = 0;
			for (const b of bodies2) if (!b.isStatic) sig += b.position.x + b.position.y;
			const moved = Math.abs(sig - lastSig);
			lastSig = sig;
			const allSpawned = pending.length === 0;
			quiet = allSpawned && moved < 0.6 ? quiet + 1 : 0;
			// Fallback: once every candy is in, simulate at most ~4 s of visible frames, then stop and cache no matter what.
			// Counted in frames, not wall-clock time, and never before every candy has dropped: a hidden tab or an
			// off-screen canvas used to burn the time budget and stop the loop with candies still undropped
			if (allSpawned) settleFrames++;
			if (allSpawned && (quiet > 20 || settleFrames > 240)) {
				running = false;
				saveLayout();
				return;
			}
			raf = requestAnimationFrame(step);
		};

		/** (Re)start the simulation after candies were added or removed */
		const wake = () => {
			if (destroyed || running) return;
			if (reduce) {
				while (pending.length) spawn();
				for (let i = 0; i < 400; i++) {
					while (pending.length) spawn();
					capSpeed();
					Matter.Engine.update(engine, 1000 / 60);
					rescue();
				}
				paint();
				saveLayout();
				return;
			}
			running = true;
			quiet = 0;
			settleFrames = 0;
			raf = requestAnimationFrame(step);
		};

		if (restored) rescue();
		if (restored && !pending.length) paint();
		else wake();

		shaker = () => {
			// Kicks stay within the speed limit, so a shake can never knock a candy through the glass
			for (const b of bodyOf.values()) {
				Matter.Sleeping.set(b, false);
				Matter.Body.setVelocity(b, { x: (Math.random() - 0.5) * 6, y: -2 - Math.random() * 2 });
			}
			quiet = 0;
			settleFrames = 0;
			wake();
		};

		reconcile = (next) => {
			const ids = new Set(next.map((c) => c.id));
			let changed = false;
			for (const [id, b] of bodyOf) {
				if (ids.has(id)) continue;
				Matter.Composite.remove(engine.world, b);
				bodies.delete(b.id);
				bodyOf.delete(id);
				changed = true;
			}
			for (let i = pending.length - 1; i >= 0; i--) if (!ids.has(pending[i].id)) pending.splice(i, 1);
			const queued = new Set(pending.map((c) => c.id));
			for (const c of next) {
				const b = bodyOf.get(c.id);
				if (b) bodies.set(b.id, c); // refresh title/tier for an existing candy
				else if (!queued.has(c.id)) {
					pending.push(c);
					changed = true;
				}
			}
			alive.splice(0, alive.length, ...next);
			if (hovered && !ids.has(hovered)) hovered = null;
			if (changed) {
				// Removed candies leave gaps: let the sleeping pile fall into them
				for (const b of bodyOf.values()) Matter.Sleeping.set(b, false);
				wake();
			} else paint();
		};

		const onMove = (e: PointerEvent) => {
			const rect = canvas.getBoundingClientRect();
			const x = ((e.clientX - rect.left) / rect.width) * W;
			const y = ((e.clientY - rect.top) / rect.height) * H;
			let hit: string | null = null;
			for (const b of Matter.Composite.allBodies(engine.world)) {
				if (b.isStatic) continue;
				const r = (b as Matter.Body & { circleRadius: number }).circleRadius;
				if ((x - b.position.x) ** 2 + (y - b.position.y) ** 2 <= r * r) hit = bodies.get(b.id)?.id ?? null;
			}
			hovered = hit;
			canvas.style.cursor = hit ? 'pointer' : 'default';
		};
		const onLeave = () => (hovered = null);
		const onClick = () => hovered && onclick?.(hovered);

		canvas.addEventListener('pointermove', onMove);
		canvas.addEventListener('pointerleave', onLeave);
		canvas.addEventListener('click', onClick);

		// Stop burning power while the canvas is invisible (navigated away or tab in the background)
		const io = new IntersectionObserver(([e]) => (visible = e?.isIntersecting ?? true), { threshold: 0 });
		io.observe(canvas);
		const onVis = () => (visible = document.visibilityState === 'visible');
		document.addEventListener('visibilitychange', onVis);

		const ro = new ResizeObserver(() => {
			fit();
			paint();
		});
		ro.observe(canvas);
		// Redraw once after a theme switch (colors must update even when the simulation is stopped)
		const themeWatch = new MutationObserver(() => { readInk(); paint(); });
		themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

		return () => {
			running = false;
			destroyed = true;
			reconcile = null;
			shaker = null;
			cancelAnimationFrame(raf);
			io.disconnect();
			ro.disconnect();
			themeWatch.disconnect();
			document.removeEventListener('visibilitychange', onVis);
			canvas.removeEventListener('pointermove', onMove);
			canvas.removeEventListener('pointerleave', onLeave);
			canvas.removeEventListener('click', onClick);
			Matter.Engine.clear(engine);
		};
	});

	// Candies completed after mount (here, in the task sheet, or synced from another device) join the running jar
	$effect(() => {
		if (fitAll) return;
		const next = fill(candies);
		untrack(() => reconcile?.(next));
	});
</script>

<figure class="jarwrap" class:shaking role="img" aria-label="{label}: holding {alive.length} candies" onanimationend={() => (shaking = false)}>
	<canvas bind:this={canvas} class="jar"></canvas>
</figure>

<style>
	.jarwrap { margin: 0; width: 100%; max-width: 320px; }
	.jarwrap.shaking { animation: wobble 0.5s ease-in-out; }
	@keyframes wobble {
		20% { transform: rotate(-6deg); }
		40% { transform: rotate(5deg); }
		60% { transform: rotate(-3deg); }
		80% { transform: rotate(2deg); }
	}
	@media (prefers-reduced-motion: reduce) {
		.jarwrap.shaking { animation: none; }
	}
	.jar { width: 100%; display: block; touch-action: manipulation; }
</style>
