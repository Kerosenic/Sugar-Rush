// Bottom toast: optional Undo, disappears on its own after a few seconds
class Toast {
	msg = $state('');
	undo = $state<(() => void) | null>(null);
	/** Incremented on every show so the toast re-enters the top layer */
	seq = $state(0);
	private timer: ReturnType<typeof setTimeout> | undefined;

	show(msg: string, undo: (() => void) | null = null, ms = 6000) {
		clearTimeout(this.timer);
		this.msg = msg;
		this.seq++;
		this.undo = undo;
		this.timer = setTimeout(() => this.hide(), ms);
	}

	hide() {
		clearTimeout(this.timer);
		this.msg = '';
		this.undo = null;
	}

	runUndo() {
		const u = this.undo;
		this.hide();
		u?.();
	}
}

export const toast = new Toast();
