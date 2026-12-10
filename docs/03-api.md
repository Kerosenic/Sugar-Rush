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

### 8. Backup and restore

```
GET  /api/export                    → { version: 3, exported_at, tasks, time: { entries, tags, settings, categories }, taxonomy: { tiers, flags }, focus, game, favorites }
POST /api/import?dry_run=1          → { dry_run: true, incoming, current, time_entries, focus_sessions?, game_events? }
POST /api/import                    → replaces the whole database, returns { dry_run:false, imported, rev, tasks }
```

v1 JSON restores tasks and keeps the existing time log. v2 restores tasks, the time log, tags, and time settings in one transaction. Exported tags are `{ id, name, description, archived }` and entries carry `tags: id[]`. Backups made before the tag merge (tags with `kind`, entries with `people`/`location`) are still accepted: tags whose trimmed names match case-insensitively merge into the first one, and each entry gets `tags` = its people plus its location, mapped to the merged IDs. A preview really validates references and time-slot conflicts, then rolls back. In a preview, `time_entries: null` means an older task-only backup, while `0` means the new-format backup has an empty time log.

The optional `game` block is `{ settings: { enabled, default_points, subtask_bonus, work_rate, price_per_min, updated_at }, tier_points: [{ tier_id, points }], events: [{ id, kind, points_milli, bank_sec, ref, date, minute, created_at }], awards: [{ task_id, event_id, points_milli }] }`. It is accepted by all three backup versions (the format stays version 3). A present `game` block replaces the game settings and the whole ledger; a backup without it keeps the current ledger and settings (tier values of tiers the backup does not restore are dropped). Restoring tasks never earns or reverses points, so without a `game` block an award can outlive its task's restored status: a restored not-done task that still holds an award gives it back (`task_reverse`) on its next write, while checking it again first just keeps the existing award (nothing more is earned). A preview of a backup with `game` adds `game_events` (the incoming event count).

The optional `favorites` block is `[{ task_id, added_at }]` (at most 80), accepted by all three versions. A present block replaces the rainbow jar; without it the current jar is kept. Either way, entries whose task is not a completed main task after the restore are dropped.

### 9. Time log and external schedules

All endpoints below live under `/api/time` and need no auth. The time log uses business dates and integer minutes from midnight; `unit_min` only affects quick capture. Minute 1440 of a day is the closing boundary.

| Method and path | Purpose |
|---|---|
| `GET /config` | Business date, category list, settings, `tags`, and `tag_usage` (`{ tag_id: entry count }`) |
| `POST /categories`, `PUT /categories/:id`, `DELETE /categories/:id` | Create and edit categories; delete a custom one or reset a built-in one to defaults |
| `PUT /settings` | Save `unit_min` (5, 10, 15), `sleep_start`, `sleep_end` |
| `GET /entries?date=YYYY-MM-DD` | The day's entries in time order; `from` and `to` (inclusive) also work |
| `GET /entries?tag=<id>&before=YYYY-MM-DD&limit=50` | Entries carrying the tag across all dates, newest first (date desc, start desc). Returns `{ entries, next_before }`; see below |
| `POST /entries` | Create one entry or an array of up to 500, committed or rolled back as a batch |
| `PATCH /entries/:id`, `DELETE /entries/:id` | Edit or delete |
| `POST /entries/:id/split` | Atomically split at an absolute minute of the day (`split_at_min`), keeping the review data |
| `POST /sleep/apply?date=YYYY-MM-DD` | Fills only the unlogged sleep stretches inside the given day, per the settings; safe to repeat |
| `GET /suggestions?category_id=growth` | Up to ten common event titles for that category |
| `POST /tags`, `PATCH /tags/:id` | Create with `name`, `description`; a name that already exists (case-insensitive) reuses that tag, or returns 409 `TAG_EXISTS` with `create_only: true`. A legacy `kind` field is ignored. Renaming or editing keeps historical references valid; renaming onto another tag's name returns 409 |
| `GET /stats?from=YYYY-MM-DD&to=YYYY-MM-DD` | Time buckets, primary-color minutes apportioned by weight, days on target, happiness and meaning distributions, and average happiness per tag |

A category object is `{ id, name, color, weights, bucket, titles, builtin, system, archived }`. `weights` are the Growth / Connection / Body proportions, summing to 1 or all 0; `bucket` is the default time bucket (`necessary`, `discretionary`, `sleep`, `stolen`); `titles` are up to 20 common events.

- Built-in categories accept changes to `name`, `color`, `bucket`, `titles` and `archived`; changing `weights` returns 400. Deleting a built-in from the UI sets `archived: true` (hidden from quick capture, entries still show and count). `DELETE` resets to defaults, which also un-archives, and returns `{ category }`.
- Archiving or deleting the last usable (non-system, non-archived) category returns 400.
- Custom category IDs look like `c-xxxxxxxx`, there are at most 24 of them, and they accept `weights` and `archived`. `DELETE` returns 409 (`CATEGORY_IN_USE`) while entries reference them; archive them instead. If existing entries override the primary colors, switching to a neutral category also returns 409; restore the preset in those entries' reviews first.
- `skipped` is the system category (`system: true`) for stretches you forgot or do not want to log: it holds its place on the timeline but is excluded from `/stats`. It cannot be edited or deleted.
- When writing an entry, `category_id` must be an existing category (archived ones included), otherwise 400.
- An entry's `tags` is a list of up to 50 unique tag IDs (default `[]`); every ID must exist (archived tags included), otherwise 400 `Tag does not exist`.
- Tag filter: `limit` is 1–100 (default 50); `before` returns only entries strictly before that date. Pages always hold whole days, so a page can exceed `limit` when its last day has more entries. `next_before` is the date to pass as `before` for the next page, or `null` when nothing older remains. An unknown tag returns `{ entries: [], next_before: null }`.
- A v2 JSON backup contains `time.categories` (edits to built-ins plus custom categories). When present on restore, categories are replaced before the time log is written; older backups without the field keep the current categories.

The schedule adapter expands a school's rotation rules, periods or date exceptions into concrete dates, then calls `POST /api/time/entries`. The batch below holds a single lesson.

```json
[
  {
    "date": "2026-12-07",
    "start_min": 480,
    "duration_min": 40,
    "category_id": "growth",
    "bucket": "necessary",
    "title": "Math class",
    "source_ref": "timetable:term-1:lesson-1"
  }
]
```

Submitting the same `source_ref` for the same date again returns the existing record, keeping the user's edits. Overlapping an existing time block returns HTTP 409 (`TIME_OVERLAP`) and rolls back the whole batch. New entries that cross midnight are split across the two days automatically. Updates, splits and deletes may carry `If-Match` (the `updated_at` from the last read) to detect stale edits. Time-log writes are independent of the to-do sync cursor.

### 10. Focus timer (pomodoro + stopwatch)

All endpoints below live under `/api/focus` and need no auth. Sessions use the same business date (`TZ_APP`) and minute-of-day (`0..1439`) as the time log; the week is Monday..Sunday.

| Method and path | Purpose |
|---|---|
| `GET /config` | `{ tiers, settings, today, time_zone }`; `tiers` are the non-deleted ones ordered by `sort` |
| `POST /tiers` | Body `{ id?, name, color }` (name 1–24 chars, trimmed; color `#rrggbb`). Returns the tier (201). Repeating a create with the same `id` returns the existing tier |
| `PATCH /tiers/:id` | Body `{ name?, color? }`; 404 for unknown or deleted tiers |
| `DELETE /tiers/:id` | Soft delete (sets `deleted_at`), 204. The tier and its tracked time disappear from `/stats`; rows stay for backups |
| `PUT /settings` | Body `{ work_min, short_min, long_min, long_every, auto_start }`: minutes are integers 1–180, `long_every` 2–12. Defaults 25 / 5 / 15 / 4 / false |
| `POST /sessions` | Body `{ id, tier_id, kind, date, start_min, duration_sec }`: `kind` is `focus` or `stopwatch`, `duration_sec` 1–86400, `tier_id` null or an existing tier (deleted ones included). Idempotent on the client-generated `id`: 201 on insert, 200 with the stored session on repeat |
| `GET /stats?date=YYYY-MM-DD` | `{ date, week_start, tiers: [{ id, name, color, today_sec, week_sec, total_sec, week_days[7] }], untiered: { today_sec, week_sec, total_sec, week_days[7] } }`. `date` defaults to today; deleted tiers and their sessions are excluded entirely |

A tier object is `{ id, name, color, sort }`. Breaks are never recorded, including stopwatch runs in Break mode (the client never posts them); the web client records a focus run when it completes, and a focus run or a Work-mode stopwatch when it is stopped after at least 60 s. While game mode is on, a newly inserted session of at least 60 s also credits work points (`round(duration_sec × work_rate / 60)` milli-points, event id `work_<sessionId>`); a repeated POST never pays twice. The alarm sound and volume are device-local and not part of the API.

Backups: `GET /api/export` also contains `focus: { tiers (deleted ones included), sessions, settings }`. On import, a present `focus` section replaces all focus data; backups without it keep the current focus data. A dry-run preview of a backup with `focus` adds `focus_sessions` (the incoming session count).

### 11. Game mode

All endpoints below live under `/api/game` and need no auth. Game mode is off by default. Points are stored as integer **milli-points** (`*_milli`, 1 pt = 1000), bought free time as integer seconds, and every event carries a `TZ_APP` journal `date` plus `minute` (`0..1439`). The ledger is append-only: corrections are compensating events.

| Method and path | Purpose |
|---|---|
| `GET /` | `{ settings, balance_milli, bank_sec, awards: { taskId: milli }, seq, today, time_zone }`. `balance_milli` is the sum of all events and may be negative; `bank_sec` is bought time left, never below 0; `seq` is the latest ledger position |
| `PUT /settings` | Strict body `{ enabled, default_points, subtask_bonus, work_rate, price_per_min, tier_points: { tierId: points }, updated_at }`. Last writer wins on `updated_at`: an older body is ignored and the current settings are returned. Replaces every tier value; unknown tier ids are dropped |
| `POST /events` | Buy: `{ id, kind: "buy", minutes, cost_milli, date, minute }` with `minutes` 5–600 in steps of 5. Spend: `{ id, kind: "spend", seconds, ref, date, minute }` with `seconds` 1–86400. Idempotent on `id`: 201 with the stored event first, 200 on repeat. Never rejected for a low balance |
| `GET /events?limit=20` | `{ events: [{ seq, id, kind, points_milli, bank_sec, ref, date, minute, created_at, title }] }`, newest first; `limit` 1–100 (default 20). `title` is the task title for task events, else `null` |

`settings` is `{ enabled, default_points (10), subtask_bonus (5), work_rate (0.2 pt per minute), price_per_min (1 pt), tier_points, updated_at }`. Point values are integers `0..100000`; `work_rate` (≤1000) and `price_per_min` (≤100000) allow up to three decimals.

Event kinds: `task` / `subtask` (a completion award), `task_reverse` (an award taken back), `task_adjust` (a done task's override changed), `work` (focus time), `buy` (points → free time: `-cost_milli` points, `+minutes×60` s), `spend` (free time used by a break: `-seconds`). Ids follow the usual rule (`[A-Za-z0-9_-]`, no `:`), e.g. `use_<runId>_<seq>` for spends.

Task awards are computed on the server inside every task write (`POST`/`PATCH /tasks`, `/sync`):

- A task that **becomes** `done` while game mode is on earns its value once: a subtask earns `subtask_bonus`; a top-level task earns its `points` override, else its tier's value from `tier_points`, else `default_points`. Completions synced while game mode is off earn nothing, even if they happened offline earlier.
- A task with an award that leaves `done` (`todo`, `doing`, `cancelled`, `delayed`) gets a `task_reverse` for exactly what it earned, **even while game mode is off**.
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
