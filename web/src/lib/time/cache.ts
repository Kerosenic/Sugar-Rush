import { time } from './client.ts';
import { configKey, dayKey, loadSnapshot } from './storage.ts';

export { cachedConfig, cachedDay, watchJournal, type JournalChange, type DaySnapshot } from './storage.ts';
export const loadConfig = () => loadSnapshot(configKey,time.config);
export const loadDay = (date: string, from = date) => loadSnapshot(dayKey(date,from), async () => {
	const [entries,stats] = await Promise.all([time.entries(date),time.stats(from,date)]);
	return { entries, stats };
});
