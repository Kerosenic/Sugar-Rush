import { tick as afterRender } from 'svelte';
import { store } from './store.svelte.ts';

type Side = 'before' | 'after';
const sortingAnimations = new WeakMap<HTMLElement, Animation>();

export function sortHandle(handle: HTMLButtonElement) {
	const item = handle.closest<HTMLElement>('[data-sort-id]')!;
	const list = item.parentElement!;
	const id = item.dataset.sortId!;
	const siblings = () => [...list.querySelectorAll<HTMLElement>(':scope > [data-sort-id]')];

	let drag: { pointer: number; touch: boolean; x: number; y: number; startX: number; startY: number } | null = null;
	let preview: HTMLElement | null = null;
	let frame = 0;
	let target: HTMLElement | undefined;
	let side: Side = 'before';

	async function reorder(targetId: string, position: Side) {
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
			store.move(id, targetId, position);
			return;
		}

		// Capture the current positions so a fast second reorder starts from what's visible.
		const beforeTop = list.getBoundingClientRect().top;
		const before = siblings().map((row) => ({
			row,
			top: row.getBoundingClientRect().top - beforeTop
		}));
		store.move(id, targetId, position);
		await afterRender();

		if (!list.isConnected) return;
		const afterTop = list.getBoundingClientRect().top;
		const moves = before.filter(({ row }) => row.parentElement === list);
		for (const { row } of moves) sortingAnimations.get(row)?.cancel();
		for (const { row, top } of moves) {
			const offset = top - (row.getBoundingClientRect().top - afterTop);
			if (Math.abs(offset) < 1) continue;
			const animation = row.animate(
				[{ transform: `translateY(${offset}px)` }, { transform: 'translateY(0)' }],
				{ duration: 240, easing: 'cubic-bezier(.2,.8,.22,1)' }
			);
			sortingAnimations.set(row, animation);
		}
	}

	function mark(next: HTMLElement | undefined, nextSide: Side) {
		if (next === target && nextSide === side) return;
		if (target) delete target.dataset.drop;
		target = next;
		side = nextSide;
		if (target) target.dataset.drop = side;
	}

	function paint(scrollAtEdge: boolean) {
		if (!drag || !preview) return;
		const { x, y, touch } = drag;
		const bounds = list.getBoundingClientRect();
		const previewX = Math.max(8, Math.min(x + 14, innerWidth - preview.offsetWidth - 8));
		preview.style.transform = `translate3d(${previewX}px, ${Math.max(4, y - (touch ? 48 : 18))}px, 0)`;
		const gutter = list.hasAttribute('data-sort-tier') ? 0 : 20;
		if (x < bounds.left - 24 || x > bounds.right + 24 || y < bounds.top - gutter || y >= bounds.bottom + gutter) {
			mark(undefined, 'before');
			return;
		}

		const items = siblings();
		const next = items.find((row) => y <= row.getBoundingClientRect().bottom) ?? items.at(-1);
		const title = next?.firstElementChild?.getBoundingClientRect();
		const nextSide = title && y < title.top + title.height / 2 ? 'before' : 'after';
		const adjacent = nextSide === 'before' ? item.nextElementSibling : item.previousElementSibling;
		mark(next === item || next === adjacent ? undefined : next, nextSide);

		const edge = 84;
		const scroll = y < edge ? -Math.ceil((edge - y) / 4)
			: y > innerHeight - edge ? Math.ceil((y - innerHeight + edge) / 4) : 0;
		if (scrollAtEdge && scroll) window.scrollBy(0, scroll);
	}

	function tick() {
		paint(true);
		frame = requestAnimationFrame(tick);
	}

	function finish(commit: boolean) {
		if (!drag) return;
		const { pointer } = drag;
		const dropId = target?.dataset.sortId;
		const dropSide = side;
		drag = null;
		cancelAnimationFrame(frame);
		mark(undefined, 'before');
		delete item.dataset.dragging;
		preview?.remove();
		preview = null;
		if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
		if (commit && dropId) void reorder(dropId, dropSide);
	}

	function down(e: PointerEvent) {
		if (!e.isPrimary || e.button !== 0 || drag || siblings().length < 2) return;
		drag = { pointer: e.pointerId, touch: e.pointerType === 'touch', x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY };
		handle.setPointerCapture(e.pointerId);
	}

	function move(e: PointerEvent) {
		if (!drag || e.pointerId !== drag.pointer) return;
		drag.x = e.clientX;
		drag.y = e.clientY;
		if (preview || Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 6) return;
		for (const row of siblings()) sortingAnimations.get(row)?.cancel();
		item.dataset.dragging = '';
		preview = document.createElement('div');
		preview.className = 'task-drag-preview';
		preview.setAttribute('aria-hidden', 'true');
		preview.textContent = item.querySelector<HTMLInputElement>('input')?.value ?? '';
		document.body.append(preview);
		tick();
	}

	function up(e: PointerEvent) {
		if (!drag || e.pointerId !== drag.pointer) return;
		drag.x = e.clientX;
		drag.y = e.clientY;
		paint(false);
		finish(true);
	}

	function cancel(e: PointerEvent) {
		if (e.pointerId === drag?.pointer) finish(false);
	}

	function key(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			finish(false);
			return;
		}
		if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
		e.preventDefault();
		const items = siblings();
		const up = e.key === 'ArrowUp';
		const next = items[items.indexOf(item) + (up ? -1 : 1)]?.dataset.sortId;
		if (next) {
			void reorder(next, up ? 'before' : 'after')
				.then(afterRender)
				.then(() => handle.focus({ preventScroll: true }));
		}
	}

	const listeners = new AbortController();
	const options = { signal: listeners.signal };
	handle.addEventListener('pointerdown', down, options);
	handle.addEventListener('pointermove', move, options);
	handle.addEventListener('pointerup', up, options);
	handle.addEventListener('pointercancel', cancel, options);
	handle.addEventListener('lostpointercapture', cancel, options);
	handle.addEventListener('keydown', key, options);

	return {
		destroy() {
			finish(false);
			listeners.abort();
		}
	};
}
