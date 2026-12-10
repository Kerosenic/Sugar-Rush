// Runtime config (all from environment variables)
const env = (k: string, d?: string) => (process.env[k] ?? d) as string;

export const PORT = Number(env('PORT', '3000'));
export const HOST = env('HOST', '0.0.0.0');
/** Business timezone: today / this week / streaks use local dates in this timezone */
export const TZ_APP = env('TZ_APP', 'Asia/Shanghai');
export const DB_PATH = env('CANDY_DB', '/data/candy.db');
export const PUBLIC_DIR = env('CANDY_PUBLIC', './public');
