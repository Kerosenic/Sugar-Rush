# Sugar Rush API (Agent edition)

Interface notes for automation Agents that read and write the to-do list. The browser UI uses the same API.

- **Base URL**: `https://sugar-rush.example.com/api`, using your own deployment domain
- **Auth**: none. Sugar Rush has no login, so every endpoint is open to anyone who can reach the host. No header or cookie is needed; there is no 401.
- **Data format**: requests and responses are JSON (UTF-8)
- **Time**: ISO 8601 UTC, e.g. `2026-01-01T10:15:00.000Z`. "Today / this week / streak" are computed in `TZ_APP`, which defaults to `Asia/Shanghai`.
- **Request body limit**: 1 MB

---

## 1. The Task object

| Field | Type | Notes |
|---|---|---|
| `id` | string | Client-generated is fine (`[A-Za-z0-9_-]`); the server is idempotent by it |
| `parent_id` | string \| null | Parent task; `null` means top level. Unlimited depth |
| `pos` | number | Sibling ordering, smaller comes first; omit on create to append at the end |
| `title` | string | Title, required, ≤500 characters |
| `status` | enum | `todo` / `doing` / `done` / `cancelled` / `delayed` |
| `tier` | number \| null | Tier id from `/taxonomy`, only meaningful at the top level |
| `flag` | string \| null | Flag id from `/taxonomy`, user-defined (`important` / `star` ship by default) |
| `note` | string \| null | Note |
| `points` | integer \| null | Game-mode value override, `0..100000`; `null` uses the tier's or default value. Only meaningful at the top level |
| `source` | string \| null | Source marker, e.g. `my-agent` |
| `source_ref` | string \| null | External unique key (such as an email Message-ID), **uniquely indexed, the idempotency key** |
| `created_at` | string | Creation time (UTC ISO) |
| `updated_at` | string | Last modified time |
| `completed_at` | string \| null | Completion time |
| `deleted_at` | string \| null | Soft-delete time |
| `rev` | number | Monotonically increasing sync cursor, read-only |

**Semantics**

- Only top-level tasks enter the candy jar (`candies` in `/stats`); subtasks record their own completion times, which feed the timeline and heatmap.
- When `status` becomes `done` without a `completed_at`, the server fills in the current time; any other status clears `completed_at`.
- Deletes are **soft deletes** and mark the whole subtree.
- `points` is a normal synced field (field-level last-writer-wins like the others). Completing, uncompleting or re-valuing a task also updates the game-mode ledger on the server in the same transaction (§2.11); it never changes the task itself.
- When creating a top-level task, a title starting with `T<n> ` is recognized as tier `n` and stripped from the title (`"T2 Review chemistry"` → `title="Review chemistry"`, `tier=2`) while tier `n` exists; otherwise the prefix stays in the title.

---

## 2. Endpoints

### 1. Query tasks

```
GET /api/tasks?status=todo&tier=1&parent_id=null
```

| Parameter | Notes |
|---|---|
| `status` | Optional, filter by status |
| `tier` | Optional, a positive tier id |
| `parent_id` | Optional; `null` returns top-level tasks only, a specific id returns that task's subtasks |

Response:

```json
{ "tasks": [ { "id": "a1", "title": "Write the weekly report", "status": "todo", "tier": 2, "...": "..." } ] }
```

Ordering: tier order as configured in `/taxonomy` (no tier last), then `pos`. **No pagination**: one call returns every match.

### 2. Create a task

```
POST /api/tasks
Content-Type: application/json

{ "title": "T2 Review chemistry", "parent_id": null, "source": "my-agent", "source_ref": "mail-12345" }
```

- `id` may be omitted (the server generates a UUID) or supplied to make replays safe.
- **With a `source_ref` that already exists, the existing record is returned (HTTP 200, not 201)**, which makes repeated email imports safe.
- Success returns `201` plus the full task object.

### 3. Update a task

```
PATCH /api/tasks/:id
Content-Type: application/json

{ "status": "done" }
```

Send only the fields you are changing (e.g. `{ "points": 20 }` or `{ "points": null }`). Returns the full updated task.

### 4. Delete a task (with its subtree)

```
DELETE /api/tasks/:id      → 204
```

### 5. Delta sync

```
GET /api/sync?since=<rev>
```

Returns every task changed after `rev` (soft deletes included):

```json
{ "rev": 152, "tasks": [ { "id": "a1", "deleted_at": "2026-01-01T10:20:00.000Z", "...": "..." } ] }
```

### 6. Submit a batch of changes

```
POST /api/sync

{
  "since": 120,
  "changes": [
    { "id": "a1", "updated_at": "2026-01-01T10:15:00.000Z", "fields": { "title": "Rename it" } },
    { "id": "b2", "updated_at": "2026-01-01T10:15:01.000Z",
      "fields": { "title": "New task", "status": "todo", "tier": 1 } }
  ]
}
```

- At most 500 changes per call.
- New tasks only need `fields.title`; the rest have defaults.
- Returns the same shape as `GET /sync` (the whole delta after `since`), so one call also picks up what others changed.

### 7. Stats (candy jar)

```
GET /api/stats
```

Returns `today` / `total` / `today_done` / `week_done` / `streak` / `by_tier` / `heat` / `candies` / `timeline`. `by_tier` counts done tasks and subtasks (a subtask counts under its nearest tiered ancestor), keyed by tier id (`other` = no tier).

`candies` holds only today's completions (business timezone); older candies stay in the heatmap, timeline and totals. The web client computes the same numbers locally (`web/src/lib/stats.ts`).

Completions on an offline day (§7b) are left out of every field. `streak` passes over offline days: they neither add to it nor break it.

### 7a. Rainbow jar (favorites)

```
GET    /api/favorites               → { favorites: [{ task_id, added_at }], max: 80 }
PUT    /api/favorites/{task_id}     → same shape; optional body { added_at } (not in the future)
DELETE /api/favorites/{task_id}     → same shape
```

- A favorite is a live link to a completed main task (`status: done`, no `parent_id`, not deleted); anything else gets `400`, an unknown task `404`.
- `PUT` is idempotent and keeps the original `added_at`; pass `added_at` to restore one (the client's Undo). `DELETE` is idempotent.
- At most 80: one more returns `409 JAR_FULL`.
- Favorites never expire by date. The server drops one when its task is deleted, un-completed or moved under a parent.
- Favorites never affect `/stats`. "Completed today only" is a UI rule, not enforced here.

### 7b. Offline days

```
GET    /api/offline-days            → { days: ["YYYY-MM-DD", ...] } (sorted)
PUT    /api/offline-days/{date}     → same shape; calls the day offline
DELETE /api/offline-days/{date}     → same shape; brings it back online
```

- `date` is a `TZ_APP` calendar day; past, today and future days are all allowed. An invalid date returns `400`. Both writes are idempotent. At most 10000 days.
- An offline day is left out of `/stats` (see §7), the time journal `/time/stats` summaries (entries stay readable and editable through `/time/entries`) and the focus `/focus/stats` totals.
- Game points (§11): calling a day offline takes back every award of tasks and subtasks completed that day and the focus/work points of that day's sessions, each as an `offline` event, and holds them. Anything completed on an offline day earns nothing and is held too. Bringing the day back online pays every held amount back as an `online` event. This happens even while game mode is off, so a round trip always balances. A held task that is no longer done by then is dropped. A points reset forgets everything held.

### 8. Backup and restore

```
GET  /api/export                    → { version: 3, exported_at, tasks, time: { entries, tags, settings, categories }, taxonomy: { tiers, flags }, focus, game, favorites, offline_days }
POST /api/import?dry_run=1          → { dry_run: true, incoming, current, time_entries, focus_sessions?, game_events? }
POST /api/import                    → replaces the whole database, returns { dry_run:false, imported, rev, tasks }
```

v1 JSON restores tasks and keeps the existing time log. v2 restores tasks, the time log, tags, and time settings in one transaction. Exported tags are `{ id, name, description, archived }` and entries carry `tags: id[]`. Backups made before the tag merge (tags with `kind`, entries with `people`/`location`) are still accepted: tags whose trimmed names match case-insensitively merge into the first one, and each entry gets `tags` = its people plus its location, mapped to the merged IDs. A preview really validates references and time-slot conflicts, then rolls back. In a preview, `time_entries: null` means an older task-only backup, while `0` means the new-format backup has an empty time log.

The optional `game` block is `{ settings: { enabled, default_points, subtask_bonus, work_rate, price_per_min, carry_cap?, updated_at }, tier_points: [{ tier_id, points }], events: [{ id, kind, points_milli, bank_sec, ref, date, minute, created_at }], awards: [{ task_id, event_id, points_milli }] }`. It is accepted by all three backup versions (the format stays version 3). A present `game` block replaces the game settings and the whole ledger; a backup without it keeps the current ledger and settings (tier values of tiers the backup does not restore are dropped). Restoring tasks never earns or reverses points, so without a `game` block an award can outlive its task's restored status: a restored not-done task that still holds an award gives it back (`task_reverse`) on its next write, while checking it again first just keeps the existing award (nothing more is earned). A preview of a backup with `game` adds `game_events` (the incoming event count).

The optional `favorites` block is `[{ task_id, added_at }]` (at most 80), accepted by all three versions. A present block replaces the rainbow jar; without it the current jar is kept. Either way, entries whose task is not a completed main task after the restore are dropped.

The optional `offline_days` block is `["YYYY-MM-DD", ...]`, accepted by all three versions. A present block replaces the offline days; without it the current ones are kept. The `game` block carries the points held for offline days as an optional `held: [{ ref, kind: 'task' | 'subtask' | 'work', points_milli, date }]`.

### 9. Time log and external schedules

All endpoints below live under `/api/time` and need no auth. The time log uses business dates and integer minutes from midnight; `unit_min` only affects quick capture. Minute 1440 of a day is the closing boundary.

| Method and path | Purpose |
|---|---|
| `GET /config` | Business date, category list, `buckets` (`[{ id, name, color }]` in display order), settings, `tags`, and `tag_usage` (`{ tag_id: entry count }`) |
| `POST /categories`, `PUT /categories/:id`, `DELETE /categories/:id` | Create and edit categories; delete a custom one or reset a built-in one to defaults |
| `POST /buckets`, `PUT /buckets/:id`, `DELETE /buckets/:id` | Create (`{ name, color? }`; name 1–40 chars, at most 20; returns 201 with the bucket) or update (`{ name, color? }`) a time bucket. `color` is `#RRGGBB`; a new bucket without one gets the first unused palette color, and an update without one keeps the current color; a name already in use returns 409 `BUCKET_EXISTS`. Deleting returns 204 and sets `bucket: null` on every entry that used it |
| `PUT /settings` | Save `unit_min` (5, 10, 15) and `sleep`: 7 entries, Monday first, each `{ start, end }` (minutes, not equal) or `null` for no sleep that weekday. Backups with the older `sleep_start`/`sleep_end` import with no sleep set |
| `GET /entries?date=YYYY-MM-DD` | The day's entries in time order; `from` and `to` (inclusive) also work |
| `GET /entries?tag=<id>&before=YYYY-MM-DD&limit=50` | Entries carrying the tag across all dates, newest first (date desc, start desc). Returns `{ entries, next_before }`; see below |
| `POST /entries` | Create one entry or an array of up to 500, committed or rolled back as a batch |
| `PATCH /entries/:id`, `DELETE /entries/:id` | Edit or delete |
| `POST /entries/:id/split` | Atomically split at an absolute minute of the day (`split_at_min`), keeping the review data |
| `POST /sleep/apply?date=YYYY-MM-DD` | Fills only the unlogged sleep stretches inside the given day, using that weekday's window: `00:00`–wake and bedtime–`24:00` when it crosses midnight. Returns 409 `NO_SLEEP_SET` if the weekday has no sleep set; safe to repeat |
| `GET /suggestions?category_id=maintenance` | Up to ten common event titles for that category |
| `POST /tags`, `PATCH /tags/:id` | Create with `name`, `description`; a name that already exists (case-insensitive) reuses that tag, or returns 409 `TAG_EXISTS` with `create_only: true`. A legacy `kind` field is ignored. Renaming or editing keeps historical references valid; renaming onto another tag's name returns 409 |
| `GET /stats?from=YYYY-MM-DD&to=YYYY-MM-DD` | Summary of the range (offline days and `skipped` time left out). See below |

`/time/stats` fields. Score averages (`happiness`, `meaning`) are weighted by entry minutes, rounded to 2 decimals, and `null` when nothing is rated; `rated` counts the entries with a happiness score.

- `total_min`, `skipped_min`, `entries`, `reviewed` (entries with `reviewed_at`), `rated_min` (minutes with a happiness score), `happiness`, `meaning`.
- `buckets`: `[{ id, name, color, minutes }]` in bucket order, plus `unbucketed_min` for entries with no bucket.
- `categories`: `[{ id, minutes, count, rated, happiness, meaning }]`, most time first.
- `daily`: one row per date from `from` to `to`: `{ date, off, blocks: [{ id, start_min, duration_min, title, category_id, bucket }] }`; `bucket` is `''` for none. Skipped blocks are included so the day can be drawn; offline days have `off: true` and no blocks.
- `hours`: 24 rows (00–23) of `{ minutes, happiness, buckets: { id: minutes }, categories: { id: minutes } }`; entries are split at hour boundaries.
- `grid`: non-empty happiness × meaning cells `{ happiness, meaning, minutes, count, entries }`; `entries` holds up to 50 of the newest `{ id, date, start_min, duration_min, title }`.
- `activities`: entries grouped by title (case-insensitive), `{ title, category_id, minutes, count, rated, happiness, meaning }`, top 50 by time; `activity_count` is the number of distinct titles.
- `tags`: every tag used in the range, most time first, as the tag object plus `{ minutes, count, rated, happiness, meaning, average }` (`average` equals `happiness`; kept for older clients).
- Kept for older clients: `days`, `highest`, `lowest`, `high`, `low`, `points`.

A category object is `{ id, name, color, titles, builtin, system, archived, tier? }`. `titles` are up to 20 common events. Legacy `weights` and `bucket` fields on writes are ignored: time buckets belong to entries.

Time buckets (time schema v7) are user-editable. Each has a `color` (time schema v9; existing buckets were colored from the palette by position). The defaults are `stolen` (Stolen / Distracted time), `necessary` (Sleep / Necessary), `break` (Break), `productivity` (Productivity) and `craft` (Craft / Development); custom ones get `b-xxxxxxxx` IDs. Each entry picks at most one: its `bucket` is a bucket ID or `null` (the default); an unknown ID returns 400. Legacy bucket IDs map on write (`sleep` → `necessary`, `discretionary` → `break`), and a legacy `custom_weights` field is ignored. "Fill in sleep" entries get `necessary`. An entry's `meaning` is an integer 1–10 or `null`; legacy text values become `null`, and a legacy `elements` field is ignored. The v7 migration cleared the old text meanings and gave every entry a bucket from its old category default (Sleep / Maintenance → `necessary`, Stolen Time → `stolen`, others → `break`, or the category's stored bucket); v8 dropped primary-color overrides and category buckets, keeping entry buckets.

- Built-in categories accept changes to `name`, `color`, `titles` and `archived`. Deleting a built-in from the UI sets `archived: true` (hidden from quick capture, entries still show and count). `DELETE` resets to defaults, which also un-archives, and returns `{ category }`.
- Task tiers are categories (time schema v6). Each tier `n` appears first in the list as `tier-n` with `tier: n`, `builtin: false`, and the tier's own `name` and `color`. `PUT` updates the task tier's name (1–24 chars) and color, and also stores `titles` and `archived`. `DELETE` resets those stored fields and returns `{ category }`; the category itself only goes away with the tier. Deleting a task tier (`DELETE /api/taxonomy/tiers/:id`) moves its entries to a new archived custom category with the same name and color, so reused tier ids start empty.
- The built-ins are `maintenance` (Sleep / Maintenance), `untiered` (Untiered, for timer runs with no tier) and `skipped`. The v8 migration removed `stolen` and the six original built-ins (`growth`, `connection`, `body`, `together`, `social`, `creative`): their entries moved to `untiered`, and writes or backups that still use those IDs are mapped to `untiered`.
- Archiving or deleting the last usable (non-system, non-archived) category returns 400.
- Custom category IDs look like `c-xxxxxxxx`, there are at most 24 of them, and they accept `archived`. `DELETE` returns 409 (`CATEGORY_IN_USE`) while entries reference them; archive them instead.
- `skipped` is the system category (`system: true`) for stretches you forgot or do not want to log: it holds its place on the timeline but is excluded from `/stats`. It cannot be edited or deleted.
- When writing an entry, `category_id` must be an existing category (archived ones included), otherwise 400.
- An entry's `tags` is a list of up to 50 unique tag IDs (default `[]`); every ID must exist (archived tags included), otherwise 400 `Tag does not exist`.
- Tag filter: `limit` is 1–100 (default 50); `before` returns only entries strictly before that date. Pages always hold whole days, so a page can exceed `limit` when its last day has more entries. `next_before` is the date to pass as `before` for the next page, or `null` when nothing older remains. An unknown tag returns `{ entries: [], next_before: null }`.
- JSON backups contain `time.buckets`; on restore they replace the current buckets before the time log is written. Buckets without a `color` get palette colors by position. Older backups without the field get the default buckets. Entries in those older backups get a bucket from their category, as in the v7 migration. An entry bucket that names no restored bucket becomes `null`.
- A v2 JSON backup contains `time.categories` (edits to built-ins plus custom categories). When present on restore, categories are replaced before the time log is written; older backups without the field keep the current categories.

The schedule adapter expands a school's rotation rules, periods or date exceptions into concrete dates, then calls `POST /api/time/entries`. The batch below holds a single lesson.

```json
[
  {
    "date": "2026-12-07",
    "start_min": 480,
    "duration_min": 40,
    "category_id": "tier-1",
    "title": "Math class",
    "bucket": "productivity",
    "source_ref": "timetable:term-1:lesson-1"
  }
]
```

Submitting the same `source_ref` for the same date again returns the existing record, keeping the user's edits. Overlapping an existing time block returns HTTP 409 (`TIME_OVERLAP`) and rolls back the whole batch. New entries that cross midnight are split across the two days automatically. Updates, splits and deletes may carry `If-Match` (the `updated_at` from the last read) to detect stale edits. Time-log writes are independent of the to-do sync cursor.

### 10. Focus timer (pomodoro + stopwatch)

All endpoints below live under `/api/focus` and need no auth. Sessions use the same business date (`TZ_APP`) and minute-of-day (`0..1439`) as the time log; the week is Monday..Sunday.

| Method and path | Purpose |
|---|---|
| `GET /config` | `{ settings, today, time_zone }`. Tiers are the task tiers from `/api/taxonomy` |
| `PUT /settings` | Body `{ work_min, short_min, long_min, long_every, auto_start, break_tier? }`: minutes are integers 1–180, `long_every` 2–12. Defaults 25 / 5 / 15 / 4 / false. `break_tier` is a task tier id or `null` (Untiered); omitted keeps the current one, an unknown id returns 400. It defaults to the tier named `BREAK` when one exists, and becomes `null` when that tier is deleted |
| `POST /sessions` | Body `{ id, kind, tier_id, task_id, tags, date, start_min, duration_sec }`: `kind` is `focus`, `stopwatch` or `break`; `duration_sec` 1–86400; `tier_id` a task tier id or null; `task_id` a task id or null; `tags` up to 50 unique journal tag ids (crafts). Idempotent on the client-generated `id`: 201 on insert, 200 with the stored session on repeat |
| `GET /stats?date=YYYY-MM-DD` | `{ date, week_start, tiers, legacy, untiered, crafts }`. `tiers` is every task tier as `{ id, name, color, today_sec, week_sec, total_sec, week_days[7] }`; `legacy` lists old timer-only tiers that still hold time (same shape, string ids); `untiered` is `{ today_sec, week_sec, total_sec, week_days[7] }`; `crafts` is `[{ id, name, today_sec, week_sec, total_sec, week_days[7] }]` per journal tag, counting all journal time with that tag. Breaks are excluded. `date` defaults to today |

On insert, an existing task decides the tier (its current tier). An unknown tier becomes null. A `break` takes `break_tier` and drops the task and tags. Every inserted session is also written to the time journal, filling only the **empty** minutes of its span (existing entries are never changed). It can cross midnight. Its category is `tier-n`, or `untiered` without a tier. Its title is the task's title, else the tier's name, else `Focus` / `Stopwatch` / `Break`. It carries the task and the known tags, and its `source_ref` is `focus:<sessionId>:<piece>`. The web client records a focus run or a break when it completes, and any run that is stopped, skipped or left after at least 60 s. While game mode is on, a newly inserted non-break session of at least 60 s also credits work points (`round(duration_sec × work_rate / 60)` milli-points, event id `work_<sessionId>`); a repeated POST never pays twice. The alarm sound and volume are device-local and not part of the API.

The old timer-only tiers (`POST/PATCH/DELETE /tiers`) were removed in focus schema v2. Their sessions keep `tier_id: null` and `legacy_tier_id`, and show under `legacy` in `/stats`. Deleting a task tier moves its sessions to a new legacy tier with the same name and color.

Backups: `GET /api/export` also contains `focus: { tiers (legacy timer tiers, deleted ones included), sessions, settings }`. Sessions from older backups with a string `tier_id` are restored as legacy. The import restores the taxonomy before the time log, so tier categories exist when entries are written. On import, a present `focus` section replaces all focus data; backups without it keep the current focus data. A dry-run preview of a backup with `focus` adds `focus_sessions` (the incoming session count).

### 11. Game mode

All endpoints below live under `/api/game` and need no auth. Game mode is off by default. Points are stored as integer **milli-points** (`*_milli`, 1 pt = 1000), bought free time as integer seconds, and every event carries a `TZ_APP` journal `date` plus `minute` (`0..1439`). The ledger is append-only: corrections are compensating events.

| Method and path | Purpose |
|---|---|
| `GET /` | `{ settings, balance_milli, bank_sec, awards: { taskId: milli }, seq, today, time_zone }`. `balance_milli` is the sum of all events and may be negative; `bank_sec` is bought time left, never below 0; `seq` is the latest ledger position |
| `PUT /settings` | Strict body `{ enabled, default_points, subtask_bonus, work_rate, price_per_min, carry_cap?, tier_points: { tierId: points }, updated_at }` (an omitted `carry_cap` keeps the current one). Last writer wins on `updated_at`: an older body is ignored and the current settings are returned. Replaces every tier value; unknown tier ids are dropped |
| `POST /events` | Buy: `{ id, kind: "buy", minutes, cost_milli, date, minute }` with `minutes` 5–600 in steps of 5. Spend: `{ id, kind: "spend", seconds, ref, date, minute }` with `seconds` 1–86400. Idempotent on `id`: 201 with the stored event first, 200 on repeat. Never rejected for a low balance |
| `GET /events?limit=20` | `{ events: [{ seq, id, kind, points_milli, bank_sec, ref, date, minute, created_at, title }] }`, newest first; `limit` 1–100 (default 20). `title` is the task title for task events, else `null` |
| `POST /reset` | Strict body `{ target: 'points' \| 'time' }`. `points`: one `reset` event of `-balance` and every task award is dropped (tasks finished before it never give points back). `time`: one `reset` event bringing bought free time (including any overspend below 0) to 0. Returns `{ event }`, or `{ event: null }` when there was nothing to reset |

`settings` is `{ enabled, default_points (10), subtask_bonus (5), work_rate (0.2 pt per minute), price_per_min (1 pt), carry_cap (100), tier_points, updated_at }`. Point values are integers `0..100000`; `work_rate` (≤1000) and `price_per_min` (≤100000) allow up to three decimals.

Event kinds: `task` / `subtask` (a completion award), `task_reverse` (an award taken back), `task_adjust` (a done task's override changed), `work` (focus time), `buy` (points → free time: `-cost_milli` points, `+minutes×60` s), `spend` (free time used by a break: `-seconds`), `expire` (daily rollover: the balance above `carry_cap` at the start of a new `TZ_APP` day, dated that day at minute 0), `reset` (manual reset, `ref` is `points` or `time`), `offline` / `online` (points held when a day is called offline and paid back when it returns, see §7b; `ref` is the task id or focus session id). Ids follow the usual rule (`[A-Za-z0-9_-]`, no `:`), e.g. `use_<runId>_<seq>` for spends.

Task awards are computed on the server inside every task write (`POST`/`PATCH /tasks`, `/sync`):

- A task that **becomes** `done` while game mode is on earns its value once: a subtask earns `subtask_bonus`; a top-level task earns its `points` override, else its tier's value from `tier_points`, else `default_points`. Completions synced while game mode is off earn nothing, even if they happened offline earlier.
- A task with an award that leaves `done` (`todo`, `doing`, `cancelled`, `delayed`) or is soft-deleted gets a `task_reverse` for exactly what it earned, **even while game mode is off**. A done task restored from delete (`deleted_at` back to `null`) earns again while game mode is on.
- Changing a done top-level task's `points` to a different value adjusts its award by the difference (`task_adjust`); clearing it (`null`) goes back to what the task earned at completion. A write that leaves `points` unchanged never re-values the task, and changing a tier's value never affects tasks already done.
- Soft deletes and moves keep the award. Because there is at most one award per task and fields merge last-writer-wins, replays and out-of-order changes are harmless.

---

## 3. Concurrency and idempotency

- **Idempotency**: `source_ref` is unique; repeating `POST /tasks` never creates duplicates.
- **Conflicts**: field-level last-writer-wins. Each field keeps its own timestamp (compared by `updated_at` on the server), so if device A renames a title while device B changes the status, neither loses.
- **Cursor**: `rev` increases monotonically. Store the last `rev` you saw and send `since=<rev>` next time to pull only the delta.

---

## 4. Errors

Uniform envelope:

```json
{ "error": { "code": "VALIDATION", "message": "Invalid parameters", "details": [ ... ] } }
```

| HTTP | code | Meaning |
|---|---|---|
| 400 | `VALIDATION` | Invalid parameters (zod issues attached) |
| 403 | `CSRF` | `Origin` present but not matching the host (browser contexts only) |
| 404 | `NOT_FOUND` | The task or endpoint does not exist |
| 409 | `CONSTRAINT` | Unique/foreign-key constraint violated (e.g. a `source_ref` clash) |
| 413 | `TOO_LARGE` | Backup import over 64 MiB, or a normal API request over 1 MiB |

---

## 5. Copy-paste examples

### curl

```bash
export SUGAR_RUSH_API='https://sugar-rush.example.com/api'   # your own deployment address

# Create one
curl -s -X POST "$SUGAR_RUSH_API/tasks" \
  -H 'Content-Type: application/json' \
  -d '{"title":"T2 Review chemistry","source":"my-agent"}'

# List today's to-dos
curl -s "$SUGAR_RUSH_API/tasks?status=todo&parent_id=null" \

# Check one off
curl -s -X PATCH "$SUGAR_RUSH_API/tasks/<id>" \
  -H 'Content-Type: application/json' \
  -d '{"status":"done"}'
```

### Python (idempotent email to-do import)

```python
import os, requests

API = os.environ["SUGAR_RUSH_API"]
H = {}   # no auth: no token or cookie needed

def upsert_from_mail(msg_id: str, title: str, note: str = "") -> dict:
    r = requests.post(f"{API}/tasks", headers=H, json={
        "title": title,
        "note": note,
        "source": "my-agent",
        "source_ref": msg_id,      # rerunning on the same email never duplicates the task
    }, timeout=10)
    r.raise_for_status()
    return r.json()

def mark_done(task_id: str) -> dict:
    r = requests.patch(f"{API}/tasks/{task_id}", headers=H, json={"status": "done"}, timeout=10)
    r.raise_for_status()
    return r.json()
```

### Delta polling (changes only)

```python
rev = 0
while True:
    r = requests.get(f"{API}/sync", headers=H, params={"since": rev}, timeout=10)
    data = r.json()
    for t in data["tasks"]:
        handle(t)          # deletes show up as a non-null deleted_at
    rev = data["rev"]
    time.sleep(30)
```

---

## 6. Boundaries

- No pagination: `/tasks` returns everything once the list grows, so the Agent trims it.
- There is no bulk delete endpoint; delete several trees with repeated `DELETE` calls, or submit `deleted_at` through `/sync`.
- Tier only affects top-level ordering; setting `tier` on a subtask is accepted but means nothing visually.
- Tiers and flags are renamed and recolored in place; deleting one that a live task still uses returns `409 TIER_IN_USE` / `FLAG_IN_USE`.
- Every "today / this week" figure follows `TZ_APP` (default `Asia/Shanghai`).
