import { defineConfig, devices } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// End-to-end tests: a server on its own port plus a temporary database, never touching local daily data
const PORT = 3100;
const DB = '/tmp/candy-e2e-' + randomUUID() + '.db';

export default defineConfig({
	testDir: './tests/e2e',
	fullyParallel: false, // Single user, single database: serial runs are steadier
	workers: 1,
	timeout: 30_000,
	reporter: [['list']],
	use: {
		baseURL: `http://127.0.0.1:${PORT}`,
		// On NixOS the Chromium bundled with Playwright lacks system libraries; point CANDY_CHROMIUM_BIN at a local Chromium
		launchOptions: process.env.CANDY_CHROMIUM_BIN ? { executablePath: process.env.CANDY_CHROMIUM_BIN } : {},
		locale: 'zh-CN',
		timezoneId: 'Asia/Shanghai',
		trace: 'retain-on-failure'
	},
	projects: [
		{ name: 'mobile', use: { ...devices['Pixel 7'] } },
		{ name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } } }
	],
	webServer: {
		command: 'node src/index.ts',
		cwd: '../server',
		port: PORT,
		reuseExistingServer: false,
		timeout: 30_000,
		env: {
			PORT: String(PORT),
			HOST: '127.0.0.1',
			CANDY_DB: DB,
			CANDY_PUBLIC: '../web/build',
		}
	}
});
