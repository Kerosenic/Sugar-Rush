// Floating always-on-top mini timer (Picture-in-Picture).
// Preferred: Document Picture-in-Picture (Chrome/Edge desktop) shows the live MiniTimer with working controls.
// Fallback: a canvas drawing of the timer streamed into a <video> in classic video PiP (Safari, iOS),
// where the PiP play/pause button starts and pauses the timer through the Media Session API.
// Both must be opened from a click; the window closes by itself when the app tab closes.
import { mount, unmount } from 'svelte';
import { theme } from '#lib/theme.svelte.ts';
import { display } from './display.svelte.ts';
import MiniTimer from './MiniTimer.svelte';
import { focusStore as f } from './timer.svelte.ts';

interface DocumentPictureInPicture extends EventTarget {
	readonly window: Window | null;
	requestWindow(options?: { width?: number; height?: number; disallowReturnToOpener?: boolean; preferInitialWindowPlacement?: boolean }): Promise<Window>;
}
declare global {
	interface Window { documentPictureInPicture?: DocumentPictureInPicture }
}

const docPip = (): DocumentPictureInPicture | null =>
	typeof window !== 'undefined' && window.documentPictureInPicture ? window.documentPictureInPicture : null;
const videoPip = () =>
	typeof document !== 'undefined' && !!document.pictureInPictureEnabled &&
	typeof HTMLCanvasElement !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype;

/** Copy the app's styles (global + component CSS) into the PiP document */
function copyStyles(to: Document) {
	for (const sheet of Array.from(document.styleSheets)) {
		try {
			const style = to.createElement('style');
			// Relative url()s (the pixel fonts) resolve against the sheet, which the PiP document can't see: make them absolute
			const base = sheet.href ?? document.baseURI;
			style.textContent = Array.from(sheet.cssRules, (r) => r.cssText).join('\n')
				.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q: string, u: string) => {
					if (/^(data|blob|https?):|^#/.test(u)) return m;
					try { return `url(${q}${new URL(u, base).href}${q})`; } catch { return m; }
				});
			to.head.append(style);
		} catch {
			// Cross-origin sheet: link it instead
			if (!sheet.href) continue;
			const link = to.createElement('link');
			link.rel = 'stylesheet';
			link.href = sheet.href;
			to.head.append(link);
		}
	}
}

class Pip {
	open = $state(false);
	readonly supported = !!docPip() || videoPip();
	private close: (() => void) | null = null;

	async toggle() {
		if (this.close) { this.close(); return; }
		try {
			if (docPip()) await this.openDocument();
			else if (videoPip()) await this.openVideo();
		} catch {
			// Refused (no user gesture, blocked by the browser): nothing opened
			// The opener may have set up its cleanup before failing
			(this.close as (() => void) | null)?.();
		}
	}

	private async openDocument() {
		const win = await docPip()!.requestWindow({ width: 300, height: 190 });
		const doc = win.document;
		doc.title = 'Sugar Rush timer';
		copyStyles(doc);
		doc.body.style.margin = '0';
		const app = mount(MiniTimer, { target: doc.body });
		// Follow the app's light/dark theme
		const stopTheme = $effect.root(() => {
			$effect(() => { doc.documentElement.dataset.theme = theme.dark ? 'dark' : 'light'; });
		});
		let done = false;
		const cleanup = () => {
			if (done) return;
			done = true;
			stopTheme();
			void unmount(app);
			this.close = null;
			this.open = false;
		};
		win.addEventListener('pagehide', cleanup, { once: true });
		this.close = () => { cleanup(); win.close(); };
		this.open = true;
	}

	private async openVideo() {
		const W = 480, H = 270;
		const canvas = document.createElement('canvas');
		canvas.width = W;
		canvas.height = H;
		const ctx = canvas.getContext('2d')!;
		const video = document.createElement('video');
		video.muted = true;
		video.playsInline = true;
		video.srcObject = canvas.captureStream();

		const draw = () => {
			const css = getComputedStyle(document.documentElement);
			const v = (name: string) => css.getPropertyValue(name).trim();
			const accent = display.color ?? v('--muted');
			ctx.fillStyle = v('--bg');
			ctx.fillRect(0, 0, W, H);
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			ctx.fillStyle = v('--muted');
			ctx.font = `26px ${v('--font-pixel')}`;
			ctx.fillText(display.caption, W / 2, 52, W - 60);
			ctx.fillStyle = v('--ink');
			ctx.font = `104px ${v('--font-pixel')}`;
			ctx.fillText(display.digits, W / 2, 142, W - 40);
			const x = 60, y = 218, w = W - 120;
			ctx.fillStyle = v('--line');
			ctx.fillRect(x, y, w, 6);
			ctx.fillStyle = accent;
			ctx.fillRect(x, y, w * Math.min(1, Math.max(0, display.progress)), 6);
		};
		// Redraw whenever what is shown changes
		const stopDraw = $effect.root(() => {
			$effect(() => {
				void [display.digits, display.caption, display.progress, display.color, theme.dark];
				draw();
			});
		});

		const session = 'mediaSession' in navigator ? navigator.mediaSession : null;
		const stopSync = $effect.root(() => {
			$effect(() => { if (session) session.playbackState = f.timer.running ? 'playing' : 'paused'; });
		});
		let handledAt = 0;
		session?.setActionHandler('play', () => { handledAt = Date.now(); f.play(); void video.play(); });
		session?.setActionHandler('pause', () => { handledAt = Date.now(); f.pause(); void video.play(); });
		// Browsers that ignore Media Session pause the video itself: treat that as the button and keep the stream live
		const onPause = () => {
			if (document.pictureInPictureElement !== video) return;
			if (Date.now() - handledAt > 500) f.toggle();
			void video.play();
		};

		let done = false;
		const cleanup = () => {
			if (done) return;
			done = true;
			stopDraw();
			stopSync();
			video.removeEventListener('pause', onPause);
			session?.setActionHandler('play', null);
			session?.setActionHandler('pause', null);
			video.srcObject = null;
			this.close = null;
			this.open = false;
		};
		this.close = () => {
			if (document.pictureInPictureElement === video) void document.exitPictureInPicture().catch(() => {});
			cleanup();
		};
		video.addEventListener('leavepictureinpicture', cleanup, { once: true });

		await video.play();
		await video.requestPictureInPicture();
		video.addEventListener('pause', onPause);
		this.open = true;
	}
}

export const pip = new Pip();
