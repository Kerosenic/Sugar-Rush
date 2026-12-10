# Candy

Candy is a self-hostable single-user to-do list. Jot down a task, break it into subtasks, and every completed top-level task drops a candy into the jar. Phone and computer share one list, and offline changes sync once the network is back.

## Deployment

Run this on a server with Git, Docker and Docker Compose v2.

```bash
git clone https://github.com/lanbinleo/Candy.git
cd Candy
bash scripts/setup.sh
```

The script builds the image and starts the service on `127.0.0.1:3000`. There is no login: anyone who can reach the port can read and write the list, so keep it on the loopback. To reach it from a phone or another device, set up an HTTPS reverse proxy as described in the [deployment runbook](docs/02-runbook.md). Timezone, port and other settings are covered in [`.env.example`](.env.example).

SQLite lives in a Docker named volume. The Settings page exports JSON backups and previews a restore. v2 holds tasks and the time log; v1 restores tasks only.

The time log records in 10-minute stretches back to back, and each day can be reviewed for happiness, people and places. Stretches you forgot or would rather not log can be marked Skipped and stay out of the stats. Settings adjusts the entry step size, the sleep window and the time categories, and switches between light, dark or follow-system. Recently viewed days and summaries can be reread offline; writing needs the network. Reloading the page keeps the selected date and review range. External timetables can plug in through the [batch entry API](docs/03-api.md).

## Make it yours with your own AI

Fork this repository and open your copy in whichever AI coding tool you use. The prompt below is a fine place to start.

> This is my Candy to-do app. Read the README and `docs/01-prd.md` first, then change the UI accent color to the one I name. Keep task syncing and the existing data intact, then run the relevant checks.

- The UI and palette live in [`web/src/`](web/src/); [`app.css`](web/src/app.css) defines the global colors.
- Tasks, syncing and data logic live in [`server/src/`](server/src/); the design notes are in [product and data model](docs/01-prd.md).
- If an AI needs to work with a deployed list, point it at the [Candy API](docs/03-api.md). There is no token or login; any client that can reach the host can read, write and import.
- Customizing only needs a copy of the repository. Keep your database and backups private. Candy itself needs no AI account or model API key.

## Development checks

Source development uses Node 24 and pnpm 11. Install the dependencies, then run the build, type checks and tests.

```bash
pnpm --dir server install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm --dir server check
pnpm --dir server test
pnpm --dir web check
pnpm --dir web build
pnpm --dir web exec playwright install chromium
pnpm --dir web test:e2e
```

On NixOS, point at the system Chromium with `CANDY_CHROMIUM_BIN=$(command -v chromium)`.
