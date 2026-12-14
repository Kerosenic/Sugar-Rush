// What the timer shows (digits, caption, progress, color), shared by the Time page and the floating mini timer.
import { taxonomy } from '#lib/taxonomy.svelte.ts';
import { focusStore as f } from './timer.svelte.ts';

/** Clock text: countdowns round up, stopwatches round down; hours only when needed */
export function clockText(ms: number, countdown: boolean): string {
	const s = countdown ? Math.ceil(ms / 1000) : Math.floor(ms / 1000);
	const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
	const mm = String(m).padStart(2, '0'), ss = String(sec).padStart(2, '0');
	return h ? `${h}:${mm}:${ss}` : `${countdown ? String(Math.floor(s / 60)).padStart(2, '0') : mm}:${ss}`;
}

class TimerDisplay {
	/** The run's task tier (a picked task's tier wins) */
	tier = $derived(taxonomy.tier(f.tierId) ?? null);
	pomodoro = $derived(f.timer.mode !== 'stopwatch');
	shownMs = $derived(this.pomodoro ? Math.max(0, f.durationMs - f.elapsedMs) : f.elapsedMs);
	digits = $derived(clockText(this.shownMs, this.pomodoro));
	progress = $derived(this.pomodoro ? (f.durationMs ? f.elapsedMs / f.durationMs : 0) : (f.elapsedMs % 60_000) / 60_000);
	caption = $derived(f.isBreak
		? (f.timer.mode === 'long' ? 'Long break' : f.timer.mode === 'short' ? 'Short break' : 'Break')
		: (f.task?.title.trim() || this.tier?.name || (f.timer.mode === 'stopwatch' ? 'Stopwatch' : 'Focus')));
	/** Ring color: the tier's color while working, neutral on breaks */
	color = $derived(f.isBreak ? null : (this.tier?.color ?? null));
}

export const display = new TimerDisplay();
