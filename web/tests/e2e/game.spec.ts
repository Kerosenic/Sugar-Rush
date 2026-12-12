import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// Game mode end to end. Both projects share one database, so every test starts from a known ledger:
// default settings, balance 0 and no bought time (zeroed with compensating buy/spend events, never by deleting).

type Snapshot = { settings: { enabled: boolean; updated_at: string }; balance_milli: number; bank_sec: number; today: string };

const DEFAULTS = { default_points: 10, subtask_bonus: 5, work_rate: 0.2, price_per_min: 1, tier_points: {} };
const FOCUS_DEFAULTS = { work_min: 25, short_min: 5, long_min: 15, long_every: 4, auto_start: false };

async function snapshot(request: APIRequestContext): Promise<Snapshot> {
	const res = await request.get('/api/game');
	expect(res.ok()).toBe(true);
	return await res.json() as Snapshot;
}

async function setGame(request: APIRequestContext, enabled: boolean) {
	const cur = await snapshot(request);
	const at = Math.max(Date.now(), Date.parse(cur.settings.updated_at) + 1);
	const res = await request.put('/api/game/settings', { data: { enabled, ...DEFAULTS, updated_at: new Date(at).toISOString() } });
	expect(res.ok()).toBe(true);
}

async function addEvent(request: APIRequestContext, event: Record<string, unknown>) {
	const { today } = await snapshot(request);
	const res = await request.post('/api/game/events', { data: { id: 'e2e_' + randomUUID(), date: today, minute: 0, ...event } });
	expect(res.status()).toBe(201);
}

/** Balance and bought time back to 0 (purchases are final, so a buy that costs the balance and a spend of the bank) */
async function zeroWallet(request: APIRequestContext) {
	let s = await snapshot(request);
	expect(s.balance_milli, 'a negative balance cannot be zeroed').toBeGreaterThanOrEqual(0);
	if (s.balance_milli > 0) await addEvent(request, { kind: 'buy', minutes: 5, cost_milli: s.balance_milli });
	s = await snapshot(request);
	if (s.bank_sec > 0) await addEvent(request, { kind: 'spend', seconds: s.bank_sec, ref: 'e2e-reset' });
	s = await snapshot(request);
	expect([s.balance_milli, s.bank_sec]).toEqual([0, 0]);
}

async function fresh(request: APIRequestContext, enabled: boolean) {
	await setGame(request, enabled);
	await zeroWallet(request);
}

async function setFocus(request: APIRequestContext, patch: Partial<typeof FOCUS_DEFAULTS> = {}) {
	const res = await request.put('/api/focus/settings', { data: { ...FOCUS_DEFAULTS, ...patch } });
	expect(res.ok()).toBe(true);
}

/** A task finished on the server through sync (earns its points while game mode is on) */
async function seedDone(request: APIRequestContext, title: string) {
	const ts = new Date().toISOString();
	const res = await request.post('/api/sync', { data: { since: 0, changes: [
		{ id: randomUUID(), updated_at: ts, fields: { title, status: 'done', completed_at: ts, created_at: ts, pos: 0 } }
	] } });
	expect(res.ok()).toBe(true);
}

const serverWallet = async (request: APIRequestContext) => {
	const s = await snapshot(request);
	return [s.balance_milli, s.bank_sec];
};

async function login(page: Page) {
	await page.goto('/');
	await expect(page.getByTestId('quick-add')).toBeVisible();
}

const tasks = (page: Page): Promise<Record<string, any>> => page.evaluate(() => JSON.parse(localStorage.getItem('candy-tasks') ?? '{}'));
const titles = (page: Page): Promise<string[]> =>
	page.locator('input[data-testid="title"]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));

async function rowOf(page: Page, title: string) {
	const t = Object.values(await tasks(page)).find((x: any) => x.title === title && !x.deleted_at);
	expect(t, `Task "${title}" should exist`).toBeTruthy();
	return page.locator(`div.row[data-id="${t.id}"]`);
}

async function quickAdd(page: Page, title: string) {
	const input = page.getByTestId('quick-add');
	await input.fill(title);
	await input.press('Enter');
	await expect.poll(() => titles(page), { timeout: 5000 }).toContain(title);
}

/** Wait until every local task change has reached the server */
const synced = (page: Page) => expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('candy-queue') ?? '[]').length), { timeout: 10_000 }).toBe(0);

async function addSub(page: Page, parent: string, child: string) {
	const row = await rowOf(page, parent);
	const mobile = (page.viewportSize()?.width ?? 1280) < 900;
	if (mobile) {
		await row.getByTestId('open-detail').click();
		const sheet = page.getByRole('dialog', { name: 'Task details' });
		const input = sheet.getByPlaceholder('Add a subtask…');
		await input.fill(child);
		await input.press('Enter');
		await expect(sheet.getByRole('button', { name: child })).toBeVisible();
		await sheet.getByRole('button', { name: 'Close' }).click();
		await expect(sheet).toHaveCount(0);
	} else {
		await row.getByTestId('add-sub').click();
		const draft = page.getByTestId('draft');
		await draft.fill(child);
		await draft.press('Enter');
	}
	await expect.poll(() => titles(page), { timeout: 5000 }).toContain(child);
}

const gameLink = (page: Page) => page.locator('aside > a[href="/game"]');
// Points on the sidebar profile card (in the DOM on phones too, just not shown)
const badge = (page: Page) => page.locator('aside').getByTestId('nav-balance');

test.afterAll(async ({ request }) => {
	// Leave game mode off (the default) for the specs that follow
	await setGame(request, false);
	await setFocus(request);
});

test('settings: game mode comes first and is off; turning it on adds the Game tab with a 0 badge and the explanation', async ({ page, request }) => {
	await fresh(request, false);
	await login(page);
	await expect(gameLink(page)).toHaveCount(0);
	await expect(page.getByTestId('profile')).toHaveCount(0);
	await page.locator('aside').getByRole('link', { name: 'Settings', exact: true }).click();
	await expect(page.locator('section.section').first()).toHaveAttribute('aria-label', 'Game mode');
	const toggle = page.getByTestId('game-toggle');
	await expect(toggle).not.toBeChecked();

	await toggle.check();
	await expect(toggle).toBeChecked();
	await expect(gameLink(page)).toBeVisible();
	await expect(badge(page)).toHaveText('0');
	await expect.poll(async () => (await snapshot(request)).settings.enabled).toBe(true);
	// Game follows game mode, not the Visibility list
	const visibility = page.getByRole('region', { name: 'Visibility' });
	await expect(visibility.getByText('Candy jar')).toBeVisible();
	await expect(visibility.getByText('Game', { exact: true })).toHaveCount(0);

	// How it works is open on the first visit and shows the live numbers
	await page.getByRole('link', { name: 'How it works →' }).click();
	await expect(page).toHaveURL(/\/game$/);
	const how = page.getByTestId('how-it-works');
	await expect(how.getByRole('button', { name: 'How it works' })).toHaveAttribute('aria-expanded', 'true');
	await expect(how).toContainText('Each subtask → +5');
	await expect(how).toContainText('1 pt = 1 min');
	await expect(page.getByTestId('game-balance')).toHaveText('0.0');

	await page.reload();
	await expect(gameLink(page)).toBeVisible();
	await page.locator('aside').getByRole('link', { name: 'Settings', exact: true }).click();
	await page.getByTestId('game-toggle').uncheck();
	await expect(gameLink(page)).toHaveCount(0);
	await expect(page.getByTestId('profile')).toHaveCount(0);
	await expect.poll(async () => (await snapshot(request)).settings.enabled).toBe(false);
});

test('task badge: set 20 points, complete for +20, undo takes them back', async ({ page, request }, info) => {
	await fresh(request, true);
	await login(page);
	const t = 'Worth twenty ' + info.project.name + ' ' + Date.now().toString(36);
	await quickAdd(page, t);
	const row = await rowOf(page, t);
	await expect(row.getByTestId('task-points')).toHaveText('10');
	await row.getByTestId('task-points').click();
	await row.getByTestId('task-points-input').fill('20');
	await row.getByTestId('task-points-input').press('Enter');
	await expect(row.getByTestId('task-points')).toHaveText('20');
	await expect(row.getByTestId('task-points')).toHaveClass(/own/);
	await synced(page);

	await row.getByTestId('check').click();
	await expect(badge(page)).toHaveText('20');
	await expect.poll(() => serverWallet(request)).toEqual([20_000, 0]);

	await page.getByTestId('toast-undo').click();
	await expect(badge(page)).toHaveText('0');
	await expect.poll(() => serverWallet(request)).toEqual([0, 0]);
	await expect((await rowOf(page, t)).getByTestId('task-points')).toHaveText('20');
});

test('task badge: leaving the field saves (no Enter on phone keypads); Escape and partial numbers never change it', async ({ page, request }, info) => {
	await fresh(request, true);
	await login(page);
	const t = 'Blur save ' + info.project.name + ' ' + Date.now().toString(36);
	await quickAdd(page, t);
	const row = await rowOf(page, t);
	const input = row.getByTestId('task-points-input');
	await row.getByTestId('task-points').click();
	await input.fill('30');
	await input.blur();
	await expect(row.getByTestId('task-points')).toHaveText('30');
	await row.getByTestId('task-points').click();
	await input.fill('40');
	await input.press('Escape');
	await expect(row.getByTestId('task-points')).toHaveText('30');
	// "-" is not a number yet: Enter keeps the field open and the override stays
	await row.getByTestId('task-points').click();
	await input.fill('');
	await input.pressSequentially('-');
	await input.press('Enter');
	await expect(input).toBeVisible();
	await input.blur();
	await expect(row.getByTestId('task-points')).toHaveText('30');
	await expect(row.getByTestId('task-points')).toHaveClass(/own/);
});

test('subtask bonus: each checked subtask pays +5, the parent its own points', async ({ page, request }, info) => {
	await fresh(request, true);
	await login(page);
	const stamp = info.project.name + ' ' + Date.now().toString(36);
	const parent = 'Bonus parent ' + stamp;
	const child = 'Bonus child ' + stamp;
	await quickAdd(page, parent);
	await addSub(page, parent, child);
	const sub = await rowOf(page, child);
	await expect(sub.getByTestId('task-points')).toHaveText('+5');
	await synced(page);

	await sub.getByTestId('check').click();
	await expect(badge(page)).toHaveText('5');
	await expect.poll(() => serverWallet(request)).toEqual([5_000, 0]);
	await (await rowOf(page, parent)).getByTestId('check').click();
	await expect(badge(page)).toHaveText('15');
	await expect.poll(() => serverWallet(request)).toEqual([15_000, 0]);
});

test('game page: buy 5 minutes of free time', async ({ page, request }, info) => {
	await fresh(request, true);
	await seedDone(request, 'Seeded win ' + info.project.name);
	await expect.poll(() => serverWallet(request)).toEqual([10_000, 0]);
	await page.goto('/game');
	await expect(page.getByTestId('game-balance')).toHaveText('10.0');
	await expect(page.getByTestId('game-bank')).toHaveText('0:00');
	const buy = page.getByTestId('buy-free-time');
	await expect(buy.getByRole('slider', { name: 'Minutes of free time' })).toHaveValue('5');
	await expect(buy).toContainText('Costs 5 pts');
	await buy.getByRole('button', { name: 'Buy' }).click();
	await expect(page.getByTestId('game-balance')).toHaveText('5.0');
	await expect(page.getByTestId('game-bank')).toHaveText('5:00');
	await expect.poll(() => serverWallet(request)).toEqual([5_000, 300]);
	await expect(page.getByTestId('game-events')).toContainText('Bought 5 min of free time');
	// Exactly 5 points left: one more purchase, then nothing is affordable
	await buy.getByRole('button', { name: 'Buy' }).click();
	await expect(page.getByTestId('game-balance')).toHaveText('0.0');
	await expect(buy).toContainText('Finish tasks to earn more');
	await expect(buy.getByRole('button', { name: 'Buy' })).toBeDisabled();
	await expect.poll(() => serverWallet(request)).toEqual([0, 600]);
});

test('typed digits: 45 becomes the focus default and survives a reload; 45:30 is rejected', async ({ page, request }) => {
	await setFocus(request);
	await page.goto('/time');
	const digits = page.getByTestId('focus-digits');
	await expect(digits).toHaveText('25:00');
	await digits.click();
	const input = page.getByTestId('focus-digits-input');
	await input.fill('45:30');
	await input.press('Enter');
	await expect(page.getByText('Whole minutes, 1–180')).toBeVisible();
	await input.fill('45');
	await input.press('Enter');
	await expect(digits).toHaveText('45:00');
	await expect.poll(async () => (await (await request.get('/api/focus/config')).json()).settings.work_min).toBe(45);
	await page.reload();
	await expect(digits).toHaveText('45:00');
	// Not editable once the timer runs
	await page.getByRole('button', { name: 'Start', exact: true }).click();
	await digits.click();
	await expect(input).toHaveCount(0);
	await page.getByRole('button', { name: 'Reset', exact: true }).click();
	await setFocus(request);
});

test('typed digits: leaving the field saves a valid value; Escape cancels', async ({ page, request }) => {
	await setFocus(request);
	await page.goto('/time');
	const digits = page.getByTestId('focus-digits');
	const input = page.getByTestId('focus-digits-input');
	await expect(digits).toHaveText('25:00');
	await digits.click();
	await input.fill('30');
	await input.blur();
	await expect(digits).toHaveText('30:00');
	await expect.poll(async () => (await (await request.get('/api/focus/config')).json()).settings.work_min).toBe(30);
	await digits.click();
	await input.fill('50');
	await input.press('Escape');
	await expect(digits).toHaveText('30:00');
	await setFocus(request);
});

test('a short break after a finished focus is free', async ({ page, request }) => {
	await fresh(request, true);
	await setFocus(request, { work_min: 1 });
	await page.clock.install();
	await page.goto('/time');
	await expect(page.getByTestId('focus-digits')).toHaveText('01:00');
	await page.getByRole('button', { name: 'Start', exact: true }).click();
	await page.clock.runFor(61_000);
	const modes = page.getByRole('group', { name: 'Timer mode' });
	await expect(modes.getByRole('button', { name: 'Short' })).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByTestId('bank-left')).toHaveText('Free break');
	// No bought time, yet the break starts
	await page.getByRole('button', { name: 'Start', exact: true }).click();
	await page.clock.runFor(10_000);
	await expect(page.getByTestId('bank-left')).toHaveText('Free break');
	await page.clock.runFor(5 * 60_000);
	await expect(modes.getByRole('button', { name: 'Focus' })).toHaveAttribute('aria-pressed', 'true');
	// The minute of focus earned 0.2 pt of work; the break spent no bought time
	await expect.poll(() => serverWallet(request)).toEqual([200, 0]);
	// (the only spend is this test's own reset at the start)
	const events = await (await request.get('/api/game/events?limit=5')).json() as { events: { kind: string; ref: string | null }[] };
	expect(events.events.filter((e) => e.kind === 'spend' && e.ref !== 'e2e-reset')).toEqual([]);
	await setFocus(request);
});

test('a paid long break: buy, it runs out and pauses with the slider and Back to work', async ({ page, request }, info) => {
	await fresh(request, true);
	await setFocus(request);
	await seedDone(request, 'Long break fund ' + info.project.name);
	await expect.poll(() => serverWallet(request)).toEqual([10_000, 0]);
	await page.clock.install();
	await page.goto('/time');
	await page.getByRole('group', { name: 'Timer mode' }).getByRole('button', { name: 'Long' }).click();
	await expect(page.getByTestId('bank-left')).toHaveText('Free time 0:00');
	const buyBox = page.getByRole('region', { name: 'Buy free time' });
	await page.getByRole('button', { name: 'Buy free time', exact: true }).click();
	await expect(buyBox).toBeVisible();
	await expect(buyBox).toContainText('Costs 5 pts');
	await buyBox.getByRole('button', { name: 'Buy', exact: true }).click();

	// The purchase starts the break, which counts the bought time down
	await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
	await page.clock.runFor(10_000);
	await expect(page.getByTestId('bank-left')).toHaveText(/^Free time left 4:5\d$/);
	await page.clock.runFor(5 * 60_000);
	await expect(page.getByRole('button', { name: 'Buy free time', exact: true })).toBeVisible();
	await expect(page.getByTestId('bank-left')).toHaveText('Free time 0:00');
	await expect(buyBox).toBeVisible();
	await expect(buyBox).toContainText('Costs 5 pts');
	await expect.poll(() => serverWallet(request)).toEqual([5_000, 0]);

	await buyBox.getByRole('button', { name: 'Back to work' }).click();
	await expect(page.getByRole('group', { name: 'Timer mode' }).getByRole('button', { name: 'Focus' })).toHaveAttribute('aria-pressed', 'true');
	await expect(buyBox).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeVisible();
});

test('a Break-mode stopwatch uses bought time and is never recorded', async ({ page, request }) => {
	await fresh(request, true);
	// Free time granted without points (cost 0) so this test does not depend on earning
	await addEvent(request, { kind: 'buy', minutes: 5, cost_milli: 0 });
	const total = async () => {
		const s = await (await request.get('/api/focus/stats')).json() as { tiers: { total_sec: number }[]; untiered?: { total_sec: number } };
		return s.tiers.reduce((n, t) => n + t.total_sec, 0) + (s.untiered?.total_sec ?? 0);
	};
	const before = await total();
	await page.clock.install();
	await page.goto('/time');
	await page.getByRole('group', { name: 'Timer mode' }).getByRole('button', { name: 'Stopwatch' }).click();
	await page.getByRole('group', { name: 'Stopwatch kind' }).getByRole('button', { name: 'Break' }).click();
	await expect(page.getByTestId('bank-left')).toHaveText('Free time left 5:00');
	await page.getByRole('button', { name: 'Start', exact: true }).click();
	await expect(page.getByRole('group', { name: 'Stopwatch kind' }).getByRole('button', { name: 'Work' })).toBeDisabled();
	await page.clock.runFor(65_000);
	await expect(page.getByTestId('bank-left')).toHaveText(/^Free time left 3:5\d$/);
	await page.getByRole('button', { name: 'Stop', exact: true }).click();
	await expect(page.getByTestId('focus-digits')).toHaveText('00:00.000');
	await expect.poll(() => serverWallet(request)).toEqual([0, 235]);
	expect(await total()).toBe(before);
	await page.getByRole('group', { name: 'Stopwatch kind' }).getByRole('button', { name: 'Work' }).click();
});

test('offline: completing a task updates the badge at once and the server agrees after sync', async ({ page, request, context }, info) => {
	await fresh(request, true);
	await login(page);
	const t = 'Offline win ' + info.project.name + ' ' + Date.now().toString(36);
	await quickAdd(page, t);
	await synced(page);
	await expect(badge(page)).toHaveText('0');
	await context.setOffline(true);
	await (await rowOf(page, t)).getByTestId('check').click();
	await expect(badge(page)).toHaveText('10');
	expect((await snapshot(request)).balance_milli).toBe(0);
	await context.setOffline(false);
	await expect.poll(() => serverWallet(request), { timeout: 10_000 }).toEqual([10_000, 0]);
	await expect(badge(page)).toHaveText('10');
});

test('profile card: points and free time at the bottom of the sidebar, renamable, opens Game; hidden on phones', async ({ page, request }, info) => {
	await fresh(request, true);
	await seedDone(request, 'Badge seed ' + info.project.name);
	await expect.poll(() => serverWallet(request)).toEqual([10_000, 0]);
	await login(page);
	await expect(badge(page)).toHaveText('10');
	await expect(gameLink(page).getByTestId('nav-balance')).toHaveCount(0);
	const card = page.getByTestId('profile');
	if (info.project.name === 'mobile') {
		await expect(card).toBeHidden();
		return;
	}
	await expect(card).toBeVisible();
	await expect(page.getByTestId('nav-bank')).toHaveText('0 min');
	// Sits below the theme toggle, which sits below the last nav link
	const theme = (await page.locator('aside .theme').boundingBox())!;
	const box = (await card.boundingBox())!;
	expect(box.y).toBeGreaterThanOrEqual(theme.y + theme.height);

	await page.getByTestId('profile-name').click();
	await page.getByTestId('profile-name-input').fill('Ace');
	await page.getByTestId('profile-name-input').press('Enter');
	await expect(page.getByTestId('profile-name')).toHaveText('Ace');
	await page.reload();
	await expect(page.getByTestId('profile-name')).toHaveText('Ace');
	await expect(page).not.toHaveURL(/\/game$/);

	await card.getByTestId('nav-bank').click();
	await expect(page).toHaveURL(/\/game$/);
});
