# Sugar Rush deployment runbook

Sugar Rush's frontend and API run in the same container, and SQLite lives at `/data/candy.db` on the `candy-data` named volume. For a first install, run `bash scripts/setup.sh` from the repository root.

## HTTPS access

Point your domain at the server, terminate TLS on the reverse proxy, and forward to `http://127.0.0.1:3000`. The proxy must preserve the request `Host` and set `X-Forwarded-Proto: https`. The backend uses them to verify where browser write requests come from. A Caddy Server example:

```caddyfile
sugar-rush.example.com {
	reverse_proxy 127.0.0.1:3000
}
```

Keep `CANDY_INSECURE_COOKIE=0` so Secure cookies stay on. Only set `CANDY_TRUST_PROXY=1` when Sugar Rush's entry point is controlled by a trusted reverse proxy that overwrites any forwarding headers the client sends. Sugar Rush's pages get their CSP from the build output, so the proxy should not add its own CSP response header.

## Updating and diagnostics

```bash
git pull --ff-only
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:3000/api/health
```

After editing `.env`, run `docker compose up -d --wait`. If you change `PORT`, update the host port in the reverse proxy and the health-check URL too. `docker compose logs sugar-rush` shows the startup log.

## No login

Sugar Rush has no password and no session. Every API route is public, so the only access control is network reach: keep `BIND=127.0.0.1` (the default) and reach the app through an HTTPS reverse proxy, `tailscale serve`, or a VPN. Never expose the port directly.

The startup log repeats this warning. `CANDY_PASSWORD_HASH`, `CANDY_AGENT_TOKEN`, `CANDY_AUTH`, `CANDY_INSECURE_COOKIE` and `CANDY_TRUST_PROXY` are gone; leftover lines in an old `.env` are ignored and can be deleted.

## Data and backups

- For routine backups use the JSON export on the Settings page. An import previews first, then asks you to confirm the replacement.
- Time-log upgrades run automatically when the original SQLite file is opened. Version 1 to 2 adds the `time_category` table. Version 2 to 3 moves existing task IDs into their own column on the time table inside a transaction, and adds an archived state for people and places; entries with no task ID stay unlinked. For rehearsals or rollbacks use a SQLite online backup or a consistent copy taken while the server is stopped, rather than copying only the main file of a WAL database that is being written.
- New JSON (v2) holds tasks and the time log. Restoring old JSON (v1) replaces tasks only. Keeping a consistent SQLite backup from before an upgrade lets you return to that point's tasks, field timestamps and session state.
- To migrate from Markdown, run `node server/scripts/md-to-backup.ts '/path/to/TODO LIST.md' > backup.json` with Node 24, then import it on the Settings page. When the old file recorded no completion time, completed items use the conversion time.
- `docker compose down` keeps the task volume; `docker compose down -v` deletes it.
