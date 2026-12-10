// Business dates: local date in TZ_APP (UTC cannot be used, or entries near midnight land on the wrong day)
import { TZ_APP } from '../config.ts';

const fmt = new Intl.DateTimeFormat('en-CA', {
	timeZone: TZ_APP,
	year: 'numeric',
	month: '2-digit',
	day: '2-digit'
});

/** YYYY-MM-DD (today in the business timezone) */
export function today(): string {
	return fmt.format(new Date());
}

/** Strictly validate a real calendar date (Date.parse normalizes 2026-02-30 into March) */
export function isISODate(s: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
	const d = new Date(s + 'T00:00:00Z');
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Whether it is later than today in the business timezone */
export function isFuture(s: string): boolean {
	return s > today();
}

export const nowISO = () => new Date().toISOString();

const clock = new Intl.DateTimeFormat('en-CA', {
	timeZone: TZ_APP,
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
	hour: '2-digit',
	minute: '2-digit',
	hourCycle: 'h23'
});

/** Journal date (YYYY-MM-DD) and minute-of-day (0..1439) of an instant in the business timezone */
export function journalNow(at: Date = new Date()): { date: string; minute: number } {
	const parts = clock.formatToParts(at);
	const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '0';
	return { date: `${get('year')}-${get('month')}-${get('day')}`, minute: (Number(get('hour')) % 24) * 60 + Number(get('minute')) };
}
