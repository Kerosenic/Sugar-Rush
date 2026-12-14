# Sugar Rush

Built for personal use: **instant capture**, a **task tree with subtasks**, and a **candy jar that records completion times**.
Single user, no login, one interface for phone and desktop, pink accent.

## Decisions made

| Question | Decision |
|---|---|
| Stack | Svelte static SPA + Node 24 + Hono + `node:sqlite`, deployed as a single Docker image |
| Auth | No login and no session: every API route is public, so deploy bound to the loopback or behind an authenticating proxy. Same-origin CSRF check still guards writes |
| Subtasks | Self-referencing `parent_id`, unlimited depth, shown indented in the UI |
| Completing the top level | Independent of subtasks: checking every subtask only prompts "check off the whole task?", it does not complete it |
| Where completions go | When a top-level task completes, the whole block (subtasks included) goes straight into the candy jar (Archive) and leaves the main list; a toast offers Undo |
| Offline writes | Required: apply locally first, queue for sending, resend automatically when the network returns; IDs are client-generated so resends are idempotent |
| Conflicts | Single user: newest field-level `updated_at` wins, no merging |
| Multi-device updates | Pull the delta on returning to the foreground, plus poll `GET /api/sync?since=` every 30 seconds; upgrade to SSE later if real time is needed |
| Frontend | Two layouts (phone: bottom bar + bottom sheet; desktop: sidebar + centered dialog) |
| Accent | Pink (light bubblegum #ffb3d9, not magenta) |
| Import/export | One-off import script for `TODO LIST.md`; optional scheduled export of a read-only `TODO.md`; full JSON backup/restore |
| Historical completion times | Reconstructed from the git history of `TODO LIST.md`: the commit where a task first flips from unchecked to checked is its completion time; only genuinely unrecoverable ones get the sentinel 1970 (totals only, no date) |
| Candy jar physics | matter-js rigid bodies, candies drop in and stack; the settled layout is cached in localStorage and reused on the next visit without re-simulating |
| Dashboard data source | Computed in the frontend straight from the local task table (`lib/stats.ts`), no `/api/stats` call: instant, works offline, updates the moment you check something off |
| Subtask collapsing | A global collapse/expand switch on the list page, plus an individual fold arrow on every row that has subtasks |
| Offline navigation | On install the Service Worker precaches every route chunk from the build manifest (`sw-manifest.json`), so page switches offline need no network |
| Performance constraints | Pause the physics canvas while it is off-screen or the tab is hidden; sync only when the page is visible, online and dirty |

## Data model

```
task     id(TEXT, client UUID) PK, parent_id?, pos(REAL), title,
         status(todo|doing|done|cancelled|delayed),
         tier?(task_tier id, only meaningful at the top level), flag?(task_flag id), note?,
         points?(0..100000, game-mode value override, top level only),
         source?, source_ref? UNIQUE,
         created_at, updated_at, completed_at?, deleted_at?
task_tier id(INTEGER) PK, name, color, pos      -- user-named tiers
task_flag id(TEXT) PK, name, color, pos         -- user-named flags
session  id_hash PK, created_at, expires_at, user_agent
game_settings     id=1, enabled, default_points, subtask_bonus, work_rate_milli, price_milli, carry_cap, settled_date, updated_at
game_tier_points  tier_id PK, points                 -- game value per task tier
game_event        seq PK, id UNIQUE, kind, points_milli, bank_sec, ref, date, minute, created_at   -- append-only ledger
game_task_award   task_id PK, event_id, points_milli -- at most one current award per task
```

- `pos` is a float: inserting among siblings takes the midpoint of its neighbours; when gaps get too small the whole level is renumbered.
- Deletes are always soft (write `deleted_at`), otherwise other devices never learn about them.
- `completed_at` is central: recorded per task (subtasks included) when it completes, feeding the timeline, heatmap and history.
- Symbol reference: `[ ]`=todo, `[/]`=doing, `[x]`=done, `[-]`=cancelled, `[>]`=delayed; `[!]`=flag important, `[*]`=flag star (the two shipped flags; flags are user-defined).

## Rules and semantics (following the lint rules of TODO LIST.md)

- Only top-level tasks (empty `parent_id`) take part in sections; completing a subtask does not change the parent's status.
- Top-level `done` / `cancelled` blocks leave the main list and enter the candy jar, sectioned by tier in the user's tier order.
- The main list orders tiers ascending; within a tier important and star float to the top and the rest keep `pos` order.
- `delayed` is its own section, is not sorted and never enters the jar.
- Undo: a completed top-level task can be undone within 6 seconds, restoring the whole block's `status` and `completed_at`.
- A tier can be typed straight into the title, e.g. `T2 Review chemistry`; it is recognized at creation and stripped from the title. Renaming a tier does not change its id, so the prefix keeps working.
- Under the quick-add bar a row of tier color dots preselects the tier for the next task (tap again to clear; the choice stays for the following adds). A typed `T<n>` prefix wins over the picked dot.
- **Repeat for all days** (Settings → Repeat): any open top-level task can be marked to repeat. On every new business day a copy (same title and tier, `source: repeat`, `source_ref: repeat:<template>:<day>`, deterministic id) is added, unless a previous copy is still open. Templates are a per-device preference in localStorage.

## Rainbow jar

- A place to keep tasks the user is proud of. It starts empty and is synced through the server (`/api/favorites`, included in backups).
- Task details of a **main task completed today** show a **Remember forever** button; once added it reads "Remembered ✓". Subtasks cannot be added.
- Capacity is 80. When full the button is disabled until a candy is removed. Candies shrink so all of them always fit.
- Entries are live links: title, tier color and size follow the task. Deleting, un-completing or nesting the task removes it from the rainbow jar; otherwise it stays forever, until the user removes it.
- Tapping a rainbow candy opens a pastel holographic **memory card**: title, tier, note, completion date, the date it was remembered, subtask progress, **Open task** and **Remove from rainbow jar** (with Undo).
- Rainbow candies never count toward any stats.

## Offline days

- Clicking a day in the jar page's **Daily completions** heatmap calls it **offline**: the cell turns grey. Clicking it again brings the day back online. No confirmation; the second click is the undo. Past days, today and the rest of this week can all be switched.
- An offline day's completions are left out of the jar counts, heatmap, streak, timeline, Done list, journal Review/Insights summaries and focus stats. The streak passes over it without breaking. Journal entries on that day stay viewable and editable.
- The jar arrows skip offline days in both directions. If today is offline, the jar page opens on the latest online day (the rainbow jar if there is none). With **Settings > Features > Offline jars** on (off by default, per device), offline days are not skipped: they show a grey "Offline" card instead of candies.
- Game points for that day (task, subtask and focus/work) are taken back and held; bringing the day back online pays them back. Anything finished on an offline day earns nothing until the day is back.
- Synced through the server (`/api/offline-days`, included in backups).

## Sync protocol

- For each change the client builds `{id, op, fields, updated_at}`, writes it to the local cache first, then queues it for sending (localStorage / IndexedDB).
- `POST /api/sync` submits a batch of changes; the server upserts idempotently by `id`, compares `updated_at` per field and lets the newer one win; it returns the server's current delta and the new `cursor`.
- `GET /api/sync?since=<cursor>` pulls the delta only (soft deletes included).
- The server-timestamped `cursor` uses a monotonically increasing `rev`, so inconsistent device clocks cannot break it.

## Pages

1. **List**: a quick-add bar at the top (Enter creates; Tab indents into a subtask, Shift+Tab outdents), the task tree grouped by tier with a one-tap subtask collapse, a collapsible Delayed section, a collapsible "Completed today" section, and a "Hidden tasks" section at the bottom (collapsed by default) for top-level tasks the user hid (per-device, stored in localStorage). Every collapsible section, per-task subtask fold and the jar timeline's subtask toggle remember their open/closed state per device, so they stay the way the user left them across reloads. Settings → Visibility → Features can hide completed tasks (per-device): the "Completed today" section and done subtasks under open tasks disappear from the list.
2. **Jar** (dashboard): `<` `>` arrows step through a row of physics jars: past days on the left, today's jar in the middle (shown first), the rainbow jar on the right. **Today's jar** holds only candies completed today (color = tier, size = subtask count, candies open their details) and starts empty each business day. Each **past day's jar** holds that day's candies the same way; `<` stops at the first day anything was completed. The **Rainbow jar** (pastel rainbow lid) holds keepsakes, see "Rainbow jar" below. Also on the page: today/this-week completions, streak, a heatmap with month and weekday ticks that fits the width, and a completion timeline that can show or hide subtasks. A per-device History switch (Settings → Visibility → Features) hides this timeline and the Game page's points history.
3. **Done**: a separate completion log, grouped by completion date newest first, with tier filters, search, subtask counts and completion times.
4. **Details**: tapping a task in-app opens a sheet (bottom drawer on phones, centered dialog on desktop, back closes the sheet first); it shows the parent chain, subtasks, creation and completion times, and edits the title, status, tier and flags in place. Visiting `/task/{id}` directly still gives a standalone page.
5. **Time**: the day's timeline. "Log a stretch" captures in four steps (time → category → event → ratings); the ratings step takes optional happiness (1–10), meaning (1–10), tags and a note, then saves with one Save tap; the duration can be a preset, "until now", or an explicit end time. Gaps can be filled quickly, merged into the previous entry, or Skipped. A skipped stretch holds its place on the timeline but enters no statistics, and can be restored to unfilled. Review opens in a sheet to change start/end, category, time bucket (single select, or None), happiness (1–10), meaning (1–10), tags and an optional note; with unsaved changes, a backdrop tap or Esc will not close it. The Review summary covers the selected day, the last 7 or 30 days ending on it, or a custom range (one chosen day, or a From–To interval of up to 366 days); for a single day the entry list below shows the day's entries with review progress ("N of M reviewed", a "Next unreviewed" button and a dot on unreviewed rows). The summary shows logged and unlogged time, time-weighted happiness and meaning (as x/10, with the rated share), the time split by bucket or category ("Color by" toggle, shared by the range charts), a Happiness × Meaning grid shaded by time with the quadrants Fun, Fulfilling, Drain and Meaningful grind (a square lists its entries; an entry opens its day review), an activities table (by title or by category: time, average happiness and meaning, count; averages from fewer than 3 rated entries are faded) and tags sorted by time. A range adds one 24-hour row per day (a row opens that day's review), time per day, and time of day with average happiness per hour. Filtering the timeline by a tag (from its header or from a tag row in Review) lists that tag's entries across all dates, newest first, grouped by date.
   - Focus timer: pomodoro (focus / short / long break) and a stopwatch. While the timer is idle in a pomodoro mode, tapping the digits lets you type whole minutes 1–180 (`45` or `45:00`; `45:30` shows "Whole minutes, 1–180"); the value is saved as that mode's new default. The stopwatch has a Work/Break toggle (only while idle): Break runs show "Break" and never count as focus time.
   - Tiers, tasks and tags:
     - The timer uses the task tiers (None + each tier). Tiers are edited in Settings → Tiers, not on the Time page.
     - A Task picker lists open top-level tasks (not done or cancelled) in tier order. Picking a task makes its tier the run's tier, and the tier chips follow it. Picking another tier chip lets go of the task.
     - Tags are journal tags picked under the timer (several at once, created inline with +). They stay picked from run to run and are hidden during breaks.
     - The stats sheet lists every tier, old timer-only tiers that still hold time (greyed), and a Tags table (today / week / total journal time per tag).
   - Journal sync: every saved run is also written to the time log, filling only the empty minutes of its span (existing entries are never changed).
     - The entry is titled after the task, else the tier, else Focus / Stopwatch / Break.
     - It is filed under the tier's category, or Untiered.
     - It carries the task and the tags.
     - Breaks are logged under the Break tier from Timer settings (default: the tier named BREAK; None files them as Untiered). They still never count as focus time or earn points.
     - Runs shorter than a minute are not saved.
   - Floating timer: a button in the Time header opens an always-on-top mini timer (caption, digits, progress, reset/start-pause/skip) that stays in sync with the page. Chrome/Edge desktop use Document Picture-in-Picture; browsers with only video Picture-in-Picture (Safari, iOS) get a drawn timer whose play/pause button starts and pauses the run. The button is hidden where neither is supported (e.g. Firefox).
   - With game mode on, a free-time line under the timer reads "Free break" (a short break after a focus that ran to 0), "Free time left m:ss" (counting down during a paid break) or "Free time 0:00". When bought time runs out the break pauses with a chime and an inline buy slider plus "Back to work" appears; with no bought time, Start becomes "Buy free time".
6. **Settings**: **Game mode** is the first section (an off-by-default switch, the line "Earn points by finishing tasks and focusing; spend them on free time for breaks", and a "How it works →" link to the Game page); then appearance (follow system / light / dark), export JSON / import JSON (game data included), display preferences, the time-log step size and per-weekday sleep times (bedtime and wake time plus Mon–Sun checkboxes; saving applies to the ticked days, "Clear ticked days" removes them, and a "Your week" list groups days with the same times, clicking a row loads it into the form; days start with no sleep set and "Fill in sleep" on such a day shows a popup pointing to Settings), time categories, time buckets, sign out.
   - Time buckets: a single list (defaults Stolen / Distracted time, Sleep / Necessary, Break, Productivity, Craft / Development) that can be added to, renamed, recolored (palette swatches or a custom color) and deleted (up to 20). Each entry picks one bucket or none in its Review; new entries start with none, and "Fill in sleep" entries get Sleep / Necessary. Deleting a bucket leaves the entries that used it with no bucket. The Logs insights' "Time by bucket" shows the share of time per bucket in its color, plus a "No bucket" share.
   - Time categories: every task tier is also a category, listed first and marked "Task tier".
     - Its name and color are the tier's, so editing either place updates both (name up to 24 characters).
     - Its common titles and archived flag are editable, and Reset restores those defaults.
     - It goes away only when the tier is deleted; its entries then move to an archived custom category with the same name.
   - Built-in categories: Sleep/Maintenance, Untiered (timer runs without a tier) and Skipped. Stolen Time and the six original ones (Growth, Connection, Body, Together, Social, Creative) were removed; their entries moved to Untiered. The built-in ones can change name, color and common titles, and can be reset to defaults. Deleting a built-in one archives it (gone from quick capture, still shown and counted in history); it can be restored. At least one usable category always remains. Custom categories (up to 24) can be deleted only while no entry uses them, otherwise they can only be archived (gone from quick capture, still shown and counted in history).
   - Dark mode: the choice is saved on the device (`candy-theme` in `localStorage`) and `/theme-init.js` applies it before first paint, so there is no white flash. The desktop sidebar also has a day/night toggle.
7. **Game** (only in the nav while game mode is on, with a points badge: a chip under the label on desktop, a small badge on the icon on mobile; whole points in the nav, one decimal on the page, negative in pink ink): balance, bought free time and the buy slider; **Reset points** / **Reset time** buttons (inline confirm, online only) that set the balance or the bought free time to 0; a collapsible **How it works** card (open on the first visit) showing the live configured values; point settings (each tier, untiered, each subtask, per minute of work, price per free minute, max carried to next day); the last 20 ledger entries.

Sheet behavior is uniform: a bottom drawer on phones (swipe down to close), a centered dialog on desktop; a backdrop tap, Esc or x closes it, and the browser back button closes the task details sheet first.

## Game mode

Optional and off by default. Points **buy free time** for breaks, framed as a reward.

- **Earning**
  - Finishing a top-level task pays its value: the per-task override (tap the badge on the row to type a number, clear it to go back), else its tier's points (set on the Game page), else the default 10.
  - Each subtask pays a flat bonus (default 5) when checked, including subtasks auto-checked by completing the parent.
  - Work pays a passive 0.2 pt per minute (focus, or the stopwatch in Work mode); it ticks up live and is committed when the session is saved. Runs under 60 s earn nothing.
  - Only completions made after game mode is turned on count, as decided by the server: a task completed offline but synced while game mode is off earns nothing.
- **Reversals**
  - Unchecking or undoing takes the points back, even while game mode is off; so does moving a done task to cancelled (or delayed).
  - Deleting a completed task (or its parent) takes its points back, even while game mode is off; undoing the delete earns them again while game mode is on. Indenting or outdenting keeps the award.
  - Changing a done task's override adjusts what it earned; changing a tier's value does not affect tasks already done.
- **Buying free time**: 1 pt per minute by default, with a slider in 5-minute steps from 5 up to what you can afford (at most 600). Purchases are final. Two offline devices that overspend both keep their purchases; the balance can go negative and buying is blocked while it is below the cost.
- **Breaks**
  - A short break right after a focus that ran to 0 is free. A short break after a skip, reset or picking Short by hand uses bought time.
  - Long breaks and Break-mode stopwatch runs use bought time live; the remaining time counts down under the timer. A paid break can start with less bought time than its length.
  - When bought time runs out: a gentle chime, the break pauses, and the buy slider appears inline with "Back to work".
  - Turning game mode off during a break stops the drain immediately.
- **Reset**: the Game page can reset points (balance to 0; tasks finished before then stop holding an award, so unchecking or deleting them later takes nothing) or bought free time (to 0) through one `reset` ledger event.
- **Daily refresh**: points refresh every day. At the start of a new day (`TZ_APP`) at most `carry_cap` points (default 100, set on the Game page) carry over; the excess expires through one `expire` ledger event. The server applies it lazily on the first game read or write of the day, so skipped days expire once; a balance at or below the cap, or negative, is untouched. Upgrading or restoring a backup never expires points before the next day.
- **Storage**: integer milli-points and seconds in an append-only ledger (`game_event`), with corrections as compensating events and at most one award per task. Task awards are computed on the server in the same transaction as the task write, so out-of-order sync and replays are harmless. Buy/spend events go through a client outbox and are idempotent on their id; work points are idempotent through `work_<sessionId>`. Settings are last-writer-wins.
- **Backups** carry an optional `game` block (settings, tier values, events, awards); a backup without it keeps the current ledger, and restoring never creates events.

## API (all under `/api`; everything except login/health needs a session or an Agent token)

> Full reference in [03-api.md](03-api.md) (fields, error codes, Agent usage and examples).

| Method | Path | Notes |
|---|---|---|
| POST | `/auth/login` `/auth/logout`, GET `/auth/me` | Sign in, sign out and session check |
| GET | `/tasks?status=&tier=&parent_id=` | Query tasks (for the frontend and Agents) |
| POST | `/tasks` | Create; with a `source_ref` that already exists it returns the existing record (idempotent) |
| PATCH | `/tasks/:id` | Update status, title, tier, flags, ordering, parent |
| DELETE | `/tasks/:id` | Soft delete (including the subtree) |
| GET/POST | `/sync` | Pull the delta / submit a batch of changes |
| GET | `/stats` | Candy jar stats: counts, streak, heatmap, timeline |
| GET/PUT/DELETE | `/favorites`, `/favorites/{task_id}` | Rainbow jar: list / remember / remove (cap 80) |
| GET/PUT/DELETE | `/offline-days`, `/offline-days/{date}` | Offline days: list / call offline / bring back online |
| GET | `/taxonomy` | Tier and flag definitions (name, color, order) |
| POST/PUT/DELETE | `/taxonomy/tiers`, `/taxonomy/flags` | Add, rename, recolor, delete a tier or flag |
| GET | `/export` | Full JSON backup |
| POST | `/import?dry_run=1` | JSON restore (preview first, then replace the whole database) |
| GET/PUT | `/game`, `/game/settings` | Game mode snapshot (settings, balance, bought time, awards) / save settings (last writer wins) |
| GET/POST | `/game/events` | Recent ledger entries / record a buy or spend (idempotent on id) |
| POST | `/game/reset` | Reset the points balance or bought free time to 0 |

## Build order

1. Backend: schema, session auth, task tree CRUD, delta sync.
2. Frontend: list page, outline-style input, completion and undo toasts, responsive layout.
3. Offline write queue and multi-device sync.
4. Candy jar dashboard.
5. `TODO LIST.md` import script, Docker deployment, optional `TODO.md` export.
