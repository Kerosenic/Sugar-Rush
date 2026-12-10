# CLAUDE.md

## Hard Rules

- `pnpm --dir server` / `pnpm --dir web` only; no root `package.json`.
- Server TS runs via Node type stripping: `.ts` extension in relative imports; no TS `enum`, no constructor parameter properties.
- Task writes only through `applyChange` (`server/src/tasks.ts`). No hard deletes; soft delete recursive over subtree.
- Task `id` client-generated; `source_ref` unique idempotency key; every write takes a new `rev`.
- Journal time: `TZ_APP` date + minute-of-day `0..1439`. Never UTC instants.
- Schema changes only via migrations (`db.ts`, `time/model.ts:migrateTime`), versioned in `meta`.
- `.env`: single-quote `CANDY_PASSWORD_HASH`; Compose expands `$`.
- Comments and user-facing strings in English.

## Authority & Links

- `docs/01-prd.md` behavior; `docs/03-api.md` endpoints; `docs/02-runbook.md` deploy.
- `server/src/app.ts` middleware order; `server/src/tasks.ts` sync merge; `server/src/time/` journal.
- `web/src/lib/store.svelte.ts` local-first store + offline queue; `web/src/lib/time/` journal client.
- `web/playwright.config.ts` e2e (port 3100, temp DB, `e2e-pass`).

## Setup / Test

```bash
pnpm --dir server install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir server check && pnpm --dir server test
pnpm --dir web check
pnpm --dir web build && pnpm --dir web test:e2e
```

- Unit tests: Vitest, in-memory SQLite.
- E2E needs web build first.

## Workflow

```bash
pnpm --dir server dev    # :3000
pnpm --dir web dev       # :5173, proxies /api
```

- Optimistic writes go through `store.svelte.ts`; views filter its single task map.

## Stop Conditions

- Ask before: hard delete, direct SQL, non-migration schema edit, API contract change, auth/CSRF/cookie/proxy change, touching `.env`/backups/deployed data.
- Refuse: bypassing auth, CSRF, rate limits, body limits; committing secrets.
