// Focus timer API client (endpoints in docs/03-api.md, mounted at /api/focus)
import { req } from '#lib/api.ts';

export interface FocusTier { id: string; name: string; color: string; sort: number }
export interface FocusSettings { work_min: number; short_min: number; long_min: number; long_every: number; auto_start: boolean }
export interface FocusConfig { tiers: FocusTier[]; settings: FocusSettings; today?: string; time_zone?: string }
export interface FocusSession {
	id: string; tier_id: string | null; kind: 'focus' | 'stopwatch'; date: string; start_min: number; duration_sec: number;
}
export interface Totals { today_sec: number; week_sec: number; total_sec: number; week_days: number[] }
export interface TierStats extends Totals { id: string; name: string; color: string }
export interface FocusStats { date: string; week_start: string; tiers: TierStats[]; untiered: Totals }

export const DEFAULT_SETTINGS: FocusSettings = { work_min: 25, short_min: 5, long_min: 15, long_every: 4, auto_start: false };

const formats = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string) {
	let f = formats.get(timeZone);
	if (!f) {
		const opts: Intl.DateTimeFormatOptions = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
		try { f = new Intl.DateTimeFormat('en-CA', { ...opts, timeZone }); } catch { f = new Intl.DateTimeFormat('en-CA', opts); }
		formats.set(timeZone, f);
	}
	return f;
}

/** Journal date (YYYY-MM-DD) and minute-of-day of an instant in the app timezone */
export function journalTime(ms: number, timeZone: string): { date: string; minute: number } {
	const parts = formatter(timeZone).formatToParts(ms);
	const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '0';
	return { date: `${get('year')}-${get('month')}-${get('day')}`, minute: (Number(get('hour')) % 24) * 60 + Number(get('minute')) };
}

export const focus = {
	config: () => req<FocusConfig>('GET', '/focus/config'),
	createTier: (b: { id?: string; name: string; color: string }) => req<FocusTier>('POST', '/focus/tiers', b),
	updateTier: (id: string, b: { name?: string; color?: string }) => req<FocusTier>('PATCH', '/focus/tiers/' + encodeURIComponent(id), b),
	removeTier: (id: string) => req<void>('DELETE', '/focus/tiers/' + encodeURIComponent(id)),
	saveSettings: (s: FocusSettings) => req<FocusSettings>('PUT', '/focus/settings', s),
	addSession: (s: FocusSession) => req<FocusSession>('POST', '/focus/sessions', s),
	stats: (date: string) => req<FocusStats>('GET', '/focus/stats?date=' + date)
};

/** Tracked time as H:MM:SS ("1:05:09", "0:00:42"); hours are not padded and may exceed 99 */
export function fmtHMS(sec: number) {
	const s = Math.max(0, Math.floor(sec));
	return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
