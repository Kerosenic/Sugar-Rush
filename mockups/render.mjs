// Renders a close-up of each mockup's sidebar footer (theme toggle + profile area, full sidebar width) to PNG,
// light and dark, with no captions. Run from web/: node ../mockups/render.mjs [page.html] [outDir]
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';

const dir = dirname(fileURLToPath(import.meta.url));
// Playwright lives in web/node_modules
const { chromium } = createRequire(join(dir, '../web/package.json'))('@playwright/test');
const file = process.argv[2] ?? 'profile-card-2.html';
const out = join(dir, process.argv[3] ?? 'png');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 3, viewport: { width: 1400, height: 900 } });
await page.goto(pathToFileURL(join(dir, file)).href);
await page.evaluate(() => document.fonts.ready);
// Freeze blinking parts in their visible state; drop captions and page header
await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; } figcaption, h1, .intro { display: none !important; }' });

for (const theme of ['light', 'dark']) {
	await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
	const figs = page.locator('figure');
	const n = await figs.count();
	for (let i = 0; i < n; i++) {
		const fig = figs.nth(i);
		const name = (await fig.getAttribute('data-name')) ?? String(i + 1);
		const side = (await fig.locator('.side').boundingBox());
		const foot = (await fig.locator('.foot').boundingBox());
		// From a little above the footer down to the sidebar's bottom, full sidebar width incl. its right border
		const y = foot.y - 24;
		await page.screenshot({ fullPage: true, path: join(out, `${name}-${theme}.png`), clip: { x: side.x, y, width: side.width, height: side.y + side.height - y } });
	}
}
await browser.close();
console.log('Wrote PNGs to', out);
