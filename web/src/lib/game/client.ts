// Game mode API client (endpoints in docs/03-api.md §11, mounted at /api/game)
import { req } from '#lib/api.ts';

export interface GameSettings {
	enabled: boolean;
	default_points: number;
	subtask_bonus: number;
	/** Points per minute of work (up to three decimals) */
	work_rate: number;
	/** Points per bought minute of free time (up to three decimals) */
	price_per_min: number;
	/** Most points kept into a new day; anything above expires at the day's start */
	carry_cap: number;
	/** Task tier id -> points */
	tier_points: Record<string, number>;
	updated_at: string;
}
export interface GameSnapshot {
	settings: GameSettings;
	balance_milli: number;
	bank_sec: number;
	/** Task id -> milli-points currently awarded for it */
	awards: Record<string, number>;
	seq: number;
	today: string;
	time_zone: string;
}
export type GameEventInput =
	| { id: string; kind: 'buy'; minutes: number; cost_milli: number; date: string; minute: number }
	| { id: string; kind: 'spend'; seconds: number; ref: string; date: string; minute: number };
export type EventKind = 'task' | 'subtask' | 'task_reverse' | 'task_adjust' | 'work' | 'buy' | 'spend' | 'expire' | 'reset' | 'offline' | 'online';
export type ResetTarget = 'points' | 'time';
export interface LedgerEvent {
	seq: number; id: string; kind: EventKind; points_milli: number; bank_sec: number; ref: string | null;
	date: string; minute: number; created_at: string; title: string | null;
}

export const DEFAULT_GAME_SETTINGS: GameSettings = {
	enabled: false, default_points: 10, subtask_bonus: 5, work_rate: 0.2, price_per_min: 1, carry_cap: 100, tier_points: {}, updated_at: '1970-01-01T00:00:00.000Z'
};

export const game = {
	get: () => req<GameSnapshot>('GET', '/game'),
	saveSettings: (s: GameSettings) => req<GameSettings>('PUT', '/game/settings', s),
	addEvent: (e: GameEventInput) => req<unknown>('POST', '/game/events', e),
	reset: (target: ResetTarget) => req<{ event: LedgerEvent | null }>('POST', '/game/reset', { target }),
	events: (limit = 20) => req<{ events: LedgerEvent[] }>('GET', '/game/events?limit=' + limit)
};

/** Truncate toward zero without producing "-0" */
const trunc = (n: number) => Math.trunc(n) || 0;

/** Whole points (nav badge): 12345 milli -> "12" */
export function fmtWhole(milli: number) {
	return String(trunc(milli / 1000));
}

/** Points with one decimal (Game page): 12345 milli -> "12.3" */
export function fmtOne(milli: number) {
	const tenths = trunc(milli / 100);
	return (tenths < 0 ? '-' : '') + (Math.abs(tenths) / 10).toFixed(1);
}
