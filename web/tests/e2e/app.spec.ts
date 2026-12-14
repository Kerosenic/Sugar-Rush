import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';

// Logs and Done are hidden by default; these tests navigate through them
test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => { if (localStorage.getItem('candy-nav-hidden') === null) localStorage.setItem('candy-nav-hidden', '[]'); });
});

/** Sign in and wait until the list is usable */
async function login(page: Page) {
	await page.goto('/');
	await expect(page.getByTestId('quick-add')).toBeVisible();
}

const uniq = (s: string) => `${s}-${Date.now().toString(36)}`;

/** Task table in the local cache (local-first frontend: writes land in localStorage immediately) */
async function tasks(page: Page): Promise<Record<string, any>> {
	return page.evaluate(() => JSON.parse(localStorage.getItem('candy-tasks') ?? '{}'));
}

async function findTask(page: Page, title: string) {
	const all = await tasks(page);
	return Object.values(all).find((t: any) => t.title === title && !t.deleted_at);
}

/** Titles of every task row in the list */
async function titles(page: Page): Promise<string[]> {
	return page.locator('input[data-testid="title"]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
}

/** Locate a task row by title */
async function rowOf(page: Page, title: string) {
	const t = await findTask(page, title);
	expect(t, `Task "${title}" should exist`).toBeTruthy();
	return page.locator(`div.row[data-id="${t!.id}"]`);
}

async function quickAdd(page: Page, title: string, expectText = title) {
	const input = page.getByTestId('quick-add');
	await input.fill(title);
	await input.press('Enter');
	await expect.poll(() => titles(page), { timeout: 5000 }).toContain(expectText);
}


/** Add a subtask: inline + on desktop, from the detail sheet on phones (the inline plus is hidden on small screens to save space) */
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

async function dragAfter(page: Page, context: BrowserContext, grip: Locator, row: Locator, allowed = true) {
	await row.scrollIntoViewIfNeeded();
	await grip.scrollIntoViewIfNeeded();
	const start = (await grip.boundingBox())!;
	const end = (await row.boundingBox())!;
	const x = Math.round(start.x + start.width / 2);
	const y = Math.round(start.y + start.height / 2);
	const endY = Math.round(end.y + end.height - 5);
	const mobile = (page.viewportSize()?.width ?? 1280) < 900;
	const cdp = mobile ? await context.newCDPSession(page) : null;
	if (cdp) {
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: endY }] });
	} else {
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x, endY, { steps: 8 });
	}
	await expect(page.locator('.task-drag-preview')).toHaveCSS('animation-name', 'task-preview-lift');
	const target = row.locator('..');
	if (allowed) {
		await expect(target).toHaveAttribute('data-drop', 'after');
		expect(await target.evaluate((el) => getComputedStyle(el, '::after').height)).toBe('3px');
		await target.evaluate((el) => {
			const animate = el.animate.bind(el);
			el.animate = (...args) => {
				const animation = animate(...args);
				el.setAttribute('data-observed-easing', animation.effect?.getTiming().easing ?? '');
				return animation;
			};
		});
	} else {
		await expect(page.locator('[data-drop]')).toHaveCount(0);
	}
	if (cdp) {
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await cdp.detach();
	} else {
		await page.mouse.up();
	}
	if (allowed) await expect(target).toHaveAttribute('data-observed-easing', /^cubic-bezier/);
}

test.beforeEach(async ({ page }) => {
	await login(page);
});

test('a new task shows up in the list right away', async ({ page }) => {
	const t = uniq('Write e2e test');
	await quickAdd(page, t);
	expect(await titles(page)).toContain(t);
});

test('a T2 prefix is recognized as a tier and stripped from the title', async ({ page }) => {
	const t = uniq('Review chemistry');
	await quickAdd(page, `T2 ${t}`, t);
	const task = await findTask(page, t);
	expect(task?.tier).toBe(2);
	expect(task?.title).toBe(t);
	const row = await rowOf(page, t);
	// Tiered rows are drawn as a pixel-rounded capsule (stepped corners painted as background layers)
	expect(await row.evaluate((el) => getComputedStyle(el).backgroundImage)).toContain('linear-gradient');
	// The row tint comes from the tier color the user picked (default T2 color)
	expect(await row.evaluate((el) => getComputedStyle(el).getPropertyValue('--tier-color').trim())).toBe('#b9a8f0');
	await expect(row.getByText('ACADEMICS/WORK', { exact: true })).toBeVisible();
});

test('the inline + creates a subtask', async ({ page }) => {
	const parent = uniq('Parent task');
	const child = uniq('Subtask');
	await quickAdd(page, parent);

	await addSub(page, parent, child);

	const p = await findTask(page, parent);
	const c = await findTask(page, child);
	expect(c?.parent_id).toBe(p?.id);
});

test('Tab on a task row indents it under the previous item, Shift+Tab moves it back', async ({ page }) => {
	const first = uniq('Previous item');
	const second = uniq('Next item');
	await quickAdd(page, first);
	await quickAdd(page, second);

	const row = await rowOf(page, second);
	const input = row.getByTestId('title');
	await input.click();
	await input.press('Tab');

	const a = await findTask(page, first);
	await expect.poll(async () => (await findTask(page, second))?.parent_id).toBe(a?.id);

	await input.press('Shift+Tab');
	await expect.poll(async () => (await findTask(page, second))?.parent_id).toBeNull();
});

test('checking a top-level task removes it from the list and shows an undo toast', async ({ page }) => {
	const t = uniq('Task to complete');
	await quickAdd(page, t);
	await (await rowOf(page, t)).getByTestId('check').click();

	await expect(page.getByTestId('toast')).toBeVisible();
	await expect(page.getByTestId('toast')).toContainText('candy jar');
	await expect.poll(() => titles(page)).not.toContain(t);
});

test('undo puts the task back in the list and clears its completion time', async ({ page }) => {
	const t = uniq('Accidental completion');
	await quickAdd(page, t);
	await (await rowOf(page, t)).getByTestId('check').click();
	await expect(page.getByTestId('toast')).toBeVisible();
	await page.getByTestId('toast-undo').click();

	await expect.poll(() => titles(page)).toContain(t);
	const task = await findTask(page, t);
	expect(task?.status).toBe('todo');
	expect(task?.completed_at).toBeNull();
});

test('the Done page groups completed tasks by date', async ({ page }) => {
	const t = uniq('Archived into Done');
	await quickAdd(page, t);
	await (await rowOf(page, t)).getByTestId('check').click();
	await expect(page.getByTestId('toast')).toBeVisible();

	await page.getByRole('link', { name: 'Done' }).click();
	await expect(page).toHaveURL(/\/done$/);
	await expect(page.getByText(t)).toBeVisible();
	// Date group heading (e.g. 12 / 03) and the count badge
	await expect(page.locator('.date').first()).toBeVisible();
});

test('the detail view shows timestamps and can change tier and status', async ({ page }) => {
	const t = uniq('Detail page task');
	await quickAdd(page, t);
	await (await rowOf(page, t)).getByTestId('open-detail').click();

	// In-app opens are a sheet and stay on the list; the back button closes the sheet first
	const sheet = page.getByRole('dialog', { name: 'Task details' });
	await expect(sheet.getByLabel('Task title')).toHaveValue(t);
	await expect(page).not.toHaveURL(/\/task\//);
	await expect(sheet.getByText(/^Created /)).toBeVisible();

	await sheet.getByRole('button', { name: 'CONNECTION', exact: true }).click();
	await expect.poll(async () => (await findTask(page, t))?.tier).toBe(3);

	await sheet.getByRole('button', { name: 'In progress', exact: true }).click();
	await expect.poll(async () => (await findTask(page, t))?.status).toBe('doing');

	await page.goBack();
	await expect(sheet).toHaveCount(0);
	await expect(page.getByTestId('quick-add')).toBeVisible();

	// Opening the link directly still gives the standalone page
	const id = (await findTask(page, t))!.id;
	await page.goto('/task/' + id);
	await expect(page.getByLabel('Task title')).toHaveValue(t);
});

test('tasks can be created offline and sync to the server once back online', async ({ page, context }) => {
	const t = uniq('Logged offline');
	await context.setOffline(true);
	await quickAdd(page, t);

	await context.setOffline(false);
	// Return to the foreground to trigger a sync, then read it back from the server to confirm it persisted
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await expect
		.poll(
			async () => {
				const res = await page.request.get('/api/tasks?status=todo&parent_id=null');
				const body = await res.json();
				return body.tasks.some((x: any) => x.title === t);
			},
			{ timeout: 15_000 }
		)
		.toBe(true);
});

test('the candy jar renders candies with the physics engine (canvas has content)', async ({ page }) => {
	const t = uniq('Candy in the jar');
	await quickAdd(page, t);
	await (await rowOf(page, t)).getByTestId('check').click();
	await expect(page.getByTestId('toast')).toBeVisible();

	await page.getByRole('link', { name: 'Candy jar' }).click();
	await expect(page).toHaveURL(/\/jar$/);
	const canvas = page.locator('canvas');
	await expect(canvas).toBeVisible();

	// Wait for the physics to settle, then sample the canvas to confirm candies were drawn (not fully transparent)
	const painted = await expect
		.poll(
			async () =>
				canvas.evaluate((el: HTMLCanvasElement) => {
					const ctx = el.getContext('2d');
					if (!ctx || !el.width) return 0;
					const d = ctx.getImageData(0, 0, el.width, el.height).data;
					let n = 0;
					for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++;
					return n;
				}),
			{ timeout: 15_000 }
		)
		.toBeGreaterThan(500);
});

test('a candy completed elsewhere while the jar is open drops into it', async ({ page }) => {
	await login(page);
	await page.getByRole('link', { name: 'Candy jar' }).click();
	await expect(page.getByTestId('jar-title')).toHaveText("Today's jar");
	const jar = page.locator('figure.jarwrap');
	const count = async () => Number(/holding (\d+) candies/.exec((await jar.getAttribute('aria-label')) ?? '')?.[1]);
	const before = await count();

	// Another device finishes a task; the open page only learns about it through a background sync
	const ts = new Date().toISOString();
	const id = crypto.randomUUID();
	const res = await page.request.post('/api/sync', {
		data: { since: 0, changes: [{ id, updated_at: ts, fields: { title: uniq('Done on the phone'), status: 'done', completed_at: ts, created_at: ts, pos: 1 } }] }
	});
	expect(res.ok()).toBeTruthy();
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

	await expect.poll(count, { timeout: 10_000 }).toBe(before + 1);
});

test('past jars sit left of today, the rainbow jar right of it', async ({ page }) => {
	await login(page);
	// A task finished yesterday (a full day back is always yesterday in the business timezone)
	const ts = new Date(Date.now() - 86_400_000).toISOString();
	const res = await page.request.post('/api/sync', {
		data: { since: 0, changes: [{ id: crypto.randomUUID(), updated_at: new Date().toISOString(), fields: { title: uniq('Done yesterday'), status: 'done', completed_at: ts, created_at: ts, pos: 1 } }] }
	});
	expect(res.ok()).toBeTruthy();
	await page.goto('/jar');
	await expect(page.getByTestId('jar-title')).toHaveText("Today's jar");

	await page.getByTestId('jar-prev').click();
	await expect(page.getByTestId('jar-title')).toHaveText("Yesterday's jar");
	const count = async () => Number(/holding (\d+) candies/.exec((await page.locator('figure.jarwrap').getAttribute('aria-label')) ?? '')?.[1]);
	await expect.poll(count).toBeGreaterThan(0);

	await page.getByTestId('jar-next').click();
	await expect(page.getByTestId('jar-title')).toHaveText("Today's jar");
	await page.getByTestId('jar-next').click();
	await expect(page.getByTestId('jar-title')).toContainText('Rainbow jar');
	await expect(page.getByTestId('jar-next')).toBeDisabled();
});

test('clicking a heatmap day calls it offline and clicking again brings it back', async ({ page }) => {
	await login(page);
	const t = uniq('Offline day task');
	await quickAdd(page, t);
	await (await rowOf(page, t)).getByTestId('check').click();
	await expect.poll(() => titles(page)).not.toContain(t);
	await page.goto('/jar');
	await expect(page.getByTestId('jar-title')).toHaveText("Today's jar");
	const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
	const cell = page.locator(`button.day[data-day="${today}"]`);
	const todayDone = page.locator('.stats .cell').first().locator('b');
	await expect(todayDone).not.toHaveText('0');
	try {
		await cell.click();
		await expect(cell).toHaveAttribute('aria-pressed', 'true');
		await expect(todayDone).toHaveText('0');
		await expect.poll(async () => (await (await page.request.get('/api/offline-days')).json()).days).toContain(today);
		await expect.poll(async () => (await (await page.request.get('/api/stats')).json()).today_done).toBe(0);
		// Offline jars are skipped by default: today's jar is gone, in both directions
		await expect(page.getByTestId('jar-title')).not.toHaveText("Today's jar");
		await expect(page.getByTestId('jar-offline')).toHaveCount(0);
		for (let i = 0; i < 3 && !(await page.getByTestId('jar-next').isDisabled()); i++) {
			await page.getByTestId('jar-next').click();
			await expect(page.getByTestId('jar-title')).not.toHaveText("Today's jar");
		}
		await expect(page.getByTestId('jar-title')).toContainText('Rainbow jar');
		await page.getByTestId('jar-prev').click();
		await expect(page.getByTestId('jar-title')).not.toHaveText("Today's jar");
		// With Offline jars on, today's slot shows the grey card instead (survives a reload: cached and synced)
		await page.evaluate(() => localStorage.setItem('candy-show-offline-card', '1'));
		await page.reload();
		await expect(page.getByTestId('jar-title')).toHaveText("Today's jar");
		await expect(page.getByTestId('jar-offline')).toBeVisible();
	} finally {
		// Back online (the database is shared by every test)
		await cell.click();
	}
	await expect(cell).toHaveAttribute('aria-pressed', 'false');
	await expect(page.getByTestId('jar-offline')).toHaveCount(0);
	await expect(todayDone).not.toHaveText('0');
	await expect.poll(async () => (await (await page.request.get('/api/offline-days')).json()).days).not.toContain(today);
	await page.evaluate(() => localStorage.removeItem('candy-show-offline-card'));
});

test('rainbow jar: remember a task from today, open its memory card, remove and undo', async ({ page }) => {
	const t = uniq('Proud moment');
	await quickAdd(page, t);
	await (await rowOf(page, t)).getByTestId('check').click();
	await expect(page.getByTestId('toast')).toBeVisible();
	const id = (await findTask(page, t))!.id as string;

	await page.getByRole('link', { name: 'Candy jar' }).click();
	await expect(page.getByTestId('jar-title')).toHaveText("Today's jar");

	// Open it from the timeline and remember it forever
	await page.locator('button.line', { hasText: t }).click();
	const sheet = page.getByRole('dialog', { name: 'Task details' });
	await sheet.getByTestId('remember').click();
	await expect(sheet.getByTestId('remembered')).toBeVisible();
	await expect.poll(async () => (await (await page.request.get('/api/favorites')).json()).favorites.map((f: any) => f.task_id)).toContain(id);
	await sheet.getByRole('button', { name: 'Close' }).click();
	await expect(sheet).toHaveCount(0);

	// Switch to the rainbow jar
	await page.getByTestId('jar-next').click();
	await expect(page.getByTestId('jar-title')).toContainText('Rainbow jar');

	// Wait for the pile to settle (layout cached), then click our candy where the physics put it
	const layout = () => page.evaluate(() => JSON.parse(localStorage.getItem('candy-rainbow-layout') ?? 'null') as { pos: [number, number][] } | null);
	await expect.poll(layout, { timeout: 15_000 }).not.toBeNull();
	const pos = (await layout())!;
	// The other browser project shares the server, so its keepsakes may be in this jar too: try each candy until ours opens
	const box = (await page.locator('canvas').boundingBox())!;
	const card = page.getByTestId('memory-card');
	let found = false;
	for (const [x, y] of pos.pos) {
		await page.mouse.move(box.x + (x / 240) * box.width, box.y + (y / 300) * box.height);
		await page.mouse.down();
		await page.mouse.up();
		await expect(card).toBeVisible();
		if ((await card.textContent())?.includes(t)) { found = true; break; }
		await page.getByRole('dialog', { name: 'Memory' }).getByRole('button', { name: 'Close' }).click();
		await expect(card).toHaveCount(0);
	}
	expect(found).toBe(true);
	await expect(card).toContainText('Remembered Forever');
	await page.getByTestId('memory-remove').click();
	await expect(card).toHaveCount(0);
	await expect.poll(async () => (await (await page.request.get('/api/favorites')).json()).favorites.map((f: any) => f.task_id)).not.toContain(id);

	// Undo puts it back
	await page.getByTestId('toast-undo').click();
	await expect.poll(async () => (await (await page.request.get('/api/favorites')).json()).favorites.map((f: any) => f.task_id)).toContain(id);
	await expect(page.getByTestId('jar-title')).toContainText('Rainbow jar');

	// Back to today's jar
	await page.getByTestId('jar-prev').click();
	await expect(page.getByTestId('jar-title')).toHaveText("Today's jar");
});

test('one tap collapses / expands every subtask', async ({ page }) => {
	const parent = uniq('Task with subtasks');
	const child = uniq('Collapsed subtask');
	await quickAdd(page, parent);
	await addSub(page, parent, child);

	await page.getByTestId('toggle-kids').click();
	await expect.poll(() => titles(page)).not.toContain(child);
	await expect.poll(() => titles(page)).toContain(parent);

	await page.getByTestId('toggle-kids').click();
	await expect.poll(() => titles(page)).toContain(child);
});

test('hidden tasks move into a collapsed section at the bottom', async ({ page }) => {
	const title = uniq('Task to hide');
	await quickAdd(page, title);
	const row = await rowOf(page, title);
	const mobile = (page.viewportSize()?.width ?? 1280) < 900;
	if (mobile) {
		await row.getByTestId('open-detail').click();
		const sheet = page.getByRole('dialog', { name: 'Task details' });
		await sheet.getByTestId('detail-hide').click();
		await sheet.getByRole('button', { name: 'Close' }).click();
	} else {
		await row.hover();
		await row.getByTestId('hide-task').click();
	}

	const card = page.getByTestId('hidden-card');
	await expect(page.getByTestId('todo-card').locator(`input[value="${title}"]`)).toHaveCount(0);
	await expect(card.getByRole('button', { name: /Hidden tasks/ })).toHaveAttribute('aria-expanded', 'false');
	await expect.poll(() => titles(page)).not.toContain(title);

	await card.getByRole('button', { name: /Hidden tasks/ }).click();
	await expect.poll(() => titles(page)).toContain(title);

	// Hidden set and the card's open state both survive a reload (per-device preference)
	await page.reload();
	await expect(page.getByTestId('hidden-card')).toBeVisible();
	await expect.poll(() => titles(page)).toContain(title);

	// Collapsing is remembered too
	await page.getByTestId('hidden-card').getByRole('button', { name: /Hidden tasks/ }).click();
	await page.reload();
	await expect(page.getByTestId('hidden-card').getByRole('button', { name: /Hidden tasks/ })).toHaveAttribute('aria-expanded', 'false');
	await expect.poll(() => titles(page)).not.toContain(title);
});

test('completed today stays collapsed after a reload', async ({ page }) => {
	const fold = page.getByTestId('today-done').getByRole('button', { name: /Completed today/ });
	await page.goto('/');
	await expect(fold).toHaveAttribute('aria-expanded', 'true');
	await fold.click();
	await page.reload();
	await expect(fold).toHaveAttribute('aria-expanded', 'false');
	await fold.click();
	await page.reload();
	await expect(fold).toHaveAttribute('aria-expanded', 'true');
});

test('the candy jar timeline toggles subtask visibility', async ({ page }) => {
	const parent = uniq('Main task in the jar');
	const child = uniq('Subtask in the jar');
	await quickAdd(page, parent);
	await addSub(page, parent, child);

	// Completing the top level puts the whole block in the jar
	await (await rowOf(page, parent)).getByTestId('check').click();
	await expect(page.getByTestId('toast')).toBeVisible();

	await page.getByRole('link', { name: 'Candy jar' }).click();
	await expect(page.getByText(parent, { exact: true })).toBeVisible();
	// Main tasks only by default
	await expect(page.getByText(child, { exact: true })).toHaveCount(0);
	await page.getByTestId('toggle-subs').click();
	await expect(page.getByText(child, { exact: true })).toBeVisible();
});

test('switching pages offline still shows local data', async ({ page, context }) => {
	const t = uniq('Visible while offline');
	await quickAdd(page, t);

	// Wait for the Service Worker to take over and finish precaching, then go offline (real users end up in this state after a first visit)
	await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 15_000 });
	await context.setOffline(true);
	// Move between pages; everything should come from the local cache without the network
	await page.getByRole('link', { name: 'Candy jar' }).click();
	await expect(page.getByText('Total', { exact: true })).toBeVisible();
	await page.getByRole('link', { name: 'Done' }).click();
	await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible();
	await page.getByRole('link', { name: 'To-do' }).click();
	await expect.poll(() => titles(page)).toContain(t);
	await expect(page.locator('.sync.top')).toContainText('Offline');

	await context.setOffline(false);
});

test('nested collapsing: only its own branch folds; state is kept per branch; sibling titles align', async ({ page }) => {
	const parent = uniq('Fold parent');
	const c1 = uniq('Fold child 1');
	const c2 = uniq('Fold child 2');
	const g1 = uniq('Fold grandchild');

	await quickAdd(page, parent);
	await addSub(page, parent, c1);
	await addSub(page, parent, c2);
	await addSub(page, c1, g1); // Hang one more level under child 1

	const row = async (t: string) => rowOf(page, t);
	await expect.poll(() => titles(page), { timeout: 5000 }).toContain(g1);

	const parentRow = await row(parent);
	const capsule = (await parentRow.boundingBox())!;
	const arrow = (await parentRow.getByTestId('fold').locator('svg').boundingBox())!;
	const ring = (await parentRow.getByTestId('check').locator('.ring').boundingBox())!;
	expect(arrow.x - capsule.x).toBeGreaterThanOrEqual(11);
	expect(Math.abs(arrow.y + arrow.height / 2 - ring.y - ring.height / 2)).toBeLessThanOrEqual(1);

	// Folding child 1 hides only the grandchild
	await (await row(c1)).getByTestId('fold').click();
	let list = await titles(page);
	expect(list).toContain(c1);
	expect(list).toContain(c2);
	expect(list).not.toContain(g1);

	// Folding the parent hides the whole branch, leaving the parent alone
	await (await row(parent)).getByTestId('fold').click();
	list = await titles(page);
	expect(list).toContain(parent);
	expect(list).not.toContain(c1);
	expect(list).not.toContain(c2);

	// Expanding the parent: child 1 is still folded (grandchild stays hidden) and child 2 returns
	await (await row(parent)).getByTestId('fold').click();
	list = await titles(page);
	expect(list).toContain(c1);
	expect(list).toContain(c2);
	expect(list).not.toContain(g1);

	// Expanding child 1 brings the grandchild back
	await (await row(c1)).getByTestId('fold').click();
	await expect.poll(() => titles(page)).toContain(g1);

	// Title left edge: deeper levels sit further right, siblings share one edge
	const xs = await page.evaluate(() =>
		[...document.querySelectorAll('[data-testid="todo-card"] div.row[data-id]')].map((r) => ({
			d: parseInt(getComputedStyle(r).paddingLeft),
			x: Math.round(r.querySelector('input')!.getBoundingClientRect().left)
		}))
	);
	const byDepth = new Map<number, number>();
	for (const { d, x } of xs) {
		if (byDepth.has(d)) expect(Math.abs(byDepth.get(d)! - x)).toBeLessThanOrEqual(1);
		else byDepth.set(d, x);
	}
	const depths = [...byDepth.keys()].sort((a, b) => a - b);
	for (let i = 1; i < depths.length; i++) expect(byDepth.get(depths[i])!).toBeGreaterThan(byDepth.get(depths[i - 1])!);
});

test('task titles, the check-all hint and the draft input share a left edge', async ({ page }) => {
	const parent = uniq('Hint align parent');
	const c1 = uniq('Aligned child A');
	const c2 = uniq('Aligned child B');
	await quickAdd(page, parent);
	await addSub(page, parent, c1);
	await addSub(page, parent, c2);

	// Check off both subtasks (checking subtasks does not cascade to the parent)
	for (const t of [c1, c2]) {
		await expect.poll(() => titles(page), { timeout: 5000 }).toContain(t);
		await (await rowOf(page, t)).getByTestId('check').click();
	}
	const pid = (await findTask(page, parent))!.id;
	await expect(page.locator(`[data-hint-for="${pid}"]`)).toBeVisible();

	const left = (sel: string) => page.evaluate((s) => {
		const el = document.querySelector(s);
		return el ? Math.round(el.getBoundingClientRect().left) : null;
	}, sel);

	const titleX = await left(`div.row[data-id="${pid}"] input`);
	const hintX = await left(`[data-hint-for="${pid}"]`);
	expect(titleX).not.toBeNull();
	expect(hintX).toBe(titleX);

	// Open a subtask draft from the parent; the input aligns with sibling subtask titles
	const childId = (await findTask(page, c1))!.id;
	const childX = await left(`div.row[data-id="${childId}"] input`);
	await page.locator(`div.row[data-id="${pid}"] input`).click();
	await page.locator(`div.row[data-id="${pid}"] input`).press('Enter');
	await expect(page.getByTestId('draft')).toBeVisible();
	const draftX = await left('[data-testid="draft"]');
	expect(draftX).toBe(childX);
	await page.keyboard.press('Escape');
});

test('Enter on a main task expands collapsed subtasks, inserts the next row and keeps taking input', async ({ page }) => {
	const parent = uniq('Insert parent');
	const existing = uniq('Existing subtask');
	const first = uniq('First row subtask');
	const second = uniq('Second row subtask');
	await quickAdd(page, parent);
	await addSub(page, parent, existing);
	await page.getByTestId('toggle-kids').click();
	const row = await rowOf(page, parent);
	await row.getByTestId('title').press('Enter');
	const draft = page.getByTestId('draft');
	await expect(draft).toBeFocused();
	await expect(row.locator('xpath=following-sibling::*[1]').getByTestId('draft')).toBeVisible();
	await draft.fill(first);
	await draft.press('Enter');
	await expect(draft).toBeFocused();
	await draft.fill(second);
	await draft.press('Enter');
	await expect.poll(async () => (await titles(page)).filter((t) => [parent, first, second, existing].includes(t)))
		.toEqual([parent, first, second, existing]);
	expect((await findTask(page, second))?.parent_id).toBe((await findTask(page, parent))?.id);
	await draft.press('Escape');
});

test('main tasks order by tier and can be dragged within a tier with the order synced', async ({ page, context }) => {
	const first = uniq('Drag parent');
	const child = uniq('Subtask that follows');
	const second = uniq('Drop target');
	const lower = uniq('Other tier task');
	const noTier = uniq('Untiered task');
	const relevant = [first, second, child, lower, noTier];
	const order = async () => (await titles(page)).filter((t) => relevant.includes(t));
	await quickAdd(page, noTier);
	await quickAdd(page, `T4 ${lower}`, lower);
	await quickAdd(page, `T1 ${first}`, first);
	await quickAdd(page, `T1 ${second}`, second);
	await addSub(page, first, child);
	const firstRow = await rowOf(page, first);
	const secondRow = await rowOf(page, second);
	await page.getByTestId('quick-add').focus();
	const grip = firstRow.getByRole('button', { name: `Reorder ${first}` });
	await expect.poll(order).toEqual([first, child, second, lower, noTier]);
	await dragAfter(page, context, grip, await rowOf(page, lower), false);
	await expect.poll(order).toEqual([first, child, second, lower, noTier]);
	await dragAfter(page, context, grip, secondRow);
	await expect.poll(order).toEqual([second, first, child, lower, noTier]);
	await expect.poll(async () => {
		const res = await page.request.get('/api/tasks?parent_id=null');
		const { tasks } = await res.json();
		return tasks.find((t: any) => t.title === first)?.pos > tasks.find((t: any) => t.title === second)?.pos;
	}).toBe(true);
	await page.reload();
	await expect.poll(order).toEqual([second, first, child, lower, noTier]);
});

test('subtasks can be reordered by mouse and touch, their children follow and the order syncs', async ({ page, context }) => {
	const parent = uniq('Subtask sort parent');
	const first = uniq('Dragged subtask');
	const second = uniq('Same-parent target');
	const grandchild = uniq('Grandchild that follows');
	const relevant = [parent, first, second, grandchild];
	const order = async () => (await titles(page)).filter((t) => relevant.includes(t));
	await quickAdd(page, parent);
	await addSub(page, parent, first);
	await addSub(page, first, grandchild);
	await addSub(page, parent, second);
	await page.getByTestId('quick-add').focus();
	const firstRow = await rowOf(page, first);
	const grip = firstRow.getByRole('button', { name: `Reorder ${first}` });
	await expect.poll(order).toEqual([parent, first, grandchild, second]);
	await dragAfter(page, context, grip, await rowOf(page, second));
	await expect.poll(order).toEqual([parent, second, first, grandchild]);
	const parentId = (await findTask(page, parent))!.id;
	await expect.poll(async () => {
		const res = await page.request.get(`/api/tasks?parent_id=${parentId}`);
		const { tasks } = await res.json();
		return tasks.map((t: { title: string }) => t.title);
	}).toEqual([second, first]);
	await page.reload();
	await expect.poll(order).toEqual([parent, second, first, grandchild]);
});

test('Completed today starts expanded, subtasks of completed tasks start collapsed, and counts update instantly', async ({ page }) => {
	const parent = uniq('Today done parent');
	const child = uniq('Today done child');
	const old = uniq('Completed yesterday');
	const oldId = crypto.randomUUID();
	const yesterday = new Date(Date.now() - 86_400_000).toISOString();
	const seeded = await page.request.post('/api/sync', { data: { since: 0, changes: [{
		id: oldId, updated_at: yesterday, fields: { title: old, status: 'done', completed_at: yesterday }
	}] } });
	expect(seeded.ok()).toBe(true);
	await quickAdd(page, parent);
	await addSub(page, parent, child);
	const section = page.getByTestId('today-done');
	const fold = section.getByRole('button', { name: /Completed today/ });
	await expect(fold).toHaveAttribute('aria-expanded', 'true');
	const count = section.locator('.section-count');
	const before = Number(await count.textContent());
	await (await rowOf(page, child)).getByTestId('check').click();
	await expect(count).toHaveText(String(before + 1));
	await expect(section.getByText(child, { exact: true })).toBeVisible();
	await expect(section.getByText(parent, { exact: true })).toHaveCount(0);
	await expect(section.getByText(old, { exact: true })).toHaveCount(0);
	await (await rowOf(page, parent)).getByTestId('check').click();
	await expect(count).toHaveText(String(before + 2));
	await expect(section.getByText(parent, { exact: true })).toBeVisible();
	await expect(section.getByText(child, { exact: true })).toHaveCount(0);
	const parentRow = section.getByText(parent, { exact: true }).locator('../..');
	const childFold = parentRow.getByRole('button', { name: 'Expand subtasks' });
	await expect(childFold).toHaveAttribute('aria-expanded', 'false');
	await childFold.click();
	await expect(section.getByText(child, { exact: true })).toHaveCount(1);
	const childRow = section.getByText(child, { exact: true }).locator('../..');
	await expect(childRow.getByRole('button', { name: 'Uncomplete' })).toBeVisible();
	await expect.poll(() => titles(page)).not.toContain(parent);
	await page.getByTestId('toast-undo').click();
	await expect(count).toHaveText(String(before + 1));
	await expect(section.getByText(child, { exact: true })).toBeVisible();
	// Unchecking from Completed today moves the task back to the to-do list
	await section.getByText(child, { exact: true }).locator('../..').getByTestId('uncheck').click();
	await expect(count).toHaveText(String(before));
	await expect(section.getByText(child, { exact: true })).toHaveCount(0);
	await expect.poll(() => titles(page)).toContain(child);
	await expect((await rowOf(page, child)).getByTestId('check')).toHaveAttribute('aria-label', 'Complete');
	await fold.click();
	await expect(section.getByText(child, { exact: true })).toHaveCount(0);
});

test('Settings can hide completed tasks on the To-do page and history on the jar page', async ({ page }) => {
	const parent = uniq('Hide done parent');
	const open = uniq('Hide done open');
	const finished = uniq('Hide done finished');
	await quickAdd(page, parent);
	await addSub(page, parent, open);
	await addSub(page, parent, finished);
	await (await rowOf(page, finished)).getByTestId('check').click();
	await expect(page.getByTestId('today-done')).toBeVisible();
	await expect.poll(() => titles(page)).toContain(finished);

	await page.goto('/settings');
	await page.getByTestId('completed-toggle').uncheck();
	await page.getByTestId('history-toggle').uncheck();
	await page.goto('/');
	await expect(page.getByTestId('quick-add')).toBeVisible();
	await expect(page.getByTestId('today-done')).toHaveCount(0);
	await expect.poll(() => titles(page)).toContain(open);
	await expect.poll(() => titles(page)).not.toContain(finished);
	await page.goto('/jar');
	await expect(page.getByTestId('jar-title')).toBeVisible();
	await expect(page.getByTestId('jar-timeline')).toHaveCount(0);

	// Both preferences survive a reload and switch back on
	await page.goto('/settings');
	await expect(page.getByTestId('completed-toggle')).not.toBeChecked();
	await page.getByTestId('completed-toggle').check();
	await page.getByTestId('history-toggle').check();
	await page.goto('/');
	await expect(page.getByTestId('today-done')).toBeVisible();
	await expect.poll(() => titles(page)).toContain(finished);
	await page.goto('/jar');
	await expect(page.getByTestId('jar-timeline')).toBeVisible();
});
