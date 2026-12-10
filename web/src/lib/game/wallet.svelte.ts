// Links the game store and the focus timer (neither imports the other here):
// work points shown live while a work run ticks, work points of sessions still in the focus outbox,
// and buying free time that resumes a break paused for lack of it.
import { focusStore, MIN_RECORD_SEC } from '#lib/focus/timer.svelte.ts';
import { gameStore } from './game.svelte.ts';

/** Work points for a run of `sec` seconds (mirrors the server: runs under a minute earn nothing) */
const workMilli = (sec: number, rateMilli: number) => (sec < MIN_RECORD_SEC ? 0 : Math.round(sec * rateMilli / 60));

class Wallet {
	private rateMilli = $derived(Math.round(gameStore.settings.work_rate * 1000));

	/** Work points of the run on the clock right now (focus or Work-mode stopwatch); committed when the session is saved */
	liveWorkMilli = $derived.by(() => {
		if (!gameStore.enabled || focusStore.isBreak || focusStore.idle) return 0;
		const ms = focusStore.durationMs ? Math.min(focusStore.elapsedMs, focusStore.durationMs) : focusStore.elapsedMs;
		return workMilli(Math.floor(ms / 1000), this.rateMilli);
	});

	/** Work points of recorded sessions not in the game snapshot yet: still queued, or sent after that snapshot was requested */
	pendingSessionsMilli = $derived(gameStore.enabled
		? [...focusStore.outbox.filter((p) => !p.error), ...focusStore.sent.filter((p) => p.sent_at > gameStore.snapAt)]
			.reduce((n, p) => n + workMilli(p.session.duration_sec, this.rateMilli), 0)
		: 0);

	shown = $derived(gameStore.balanceMilli + this.liveWorkMilli + this.pendingSessionsMilli);

	/** Balance to display: committed points plus live and unsent work points */
	shownBalance() { return this.shown; }

	/** Purchases only use committed points (never live or unsent work points) */
	canAfford(minutes: number) { return gameStore.canAfford(minutes); }

	/** Buy free time; a break paused because it ran out continues right away */
	buy(minutes: number): boolean {
		if (!gameStore.buy(minutes)) return false;
		focusStore.resumeAfterBuy();
		return true;
	}

	backToWork() { focusStore.backToWork(); }
}

export const wallet = new Wallet();
