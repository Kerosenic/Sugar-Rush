# Sugar Rush

Sugar Rush is a free, open-source, self-hosted to-do list and time tracker with an optional (suggested) **time economy**: finish tasks and focus to earn points, then spend those points on guilt-free break time. It runs on your own machine or server, works offline, and syncs between your phone and computer.

Every task you finish drops a candy into a physics-driven jar, so your progress for the day is something you can actually see pile up.

## Features

### Tasks
- **Instant capture**: type a task and press Enter. Tab indents it into a subtask, Shift+Tab outdents. Subtasks nest as deep as you like.
- **Tiers and flags** you name and color yourself. Type `T2 Review chemistry` to file a task under tier 2 straight from the quick-add bar.
- **Repeat for all days**: mark a task to come back every morning.
- **Hidden tasks** and a one-tap subtask collapse keep the list tidy.

### Candy jar
- Finishing a task drops a candy into **today's jar** (color = tier, size = number of subtasks). The jar starts fresh each day.
- The **rainbow jar** is for keepsakes: tap a candy from today and choose *Remember forever* to keep a task you're proud of.
- Today/this-week counts, streaks, a completion heatmap, a timeline, and a separate **Done** log with search and filters.

### Time log and focus timer
- Log your day in back-to-back stretches by category, and review each one for happiness, meaning, people, places and tags. Stretches you'd rather not log can be marked *Skipped*.
- A **pomodoro timer** (focus / short break / long break) and a **stopwatch** with Work/Break modes.
- A **floating mini timer** that stays on top of other windows (Document Picture-in-Picture on Chrome/Edge, video Picture-in-Picture on Safari/iOS).

### Game mode: the time economy (on/off)
Game mode is **off by default**. Switch it on or off at any time in **Settings → Game mode**. When it's on, a **Game** tab with your points balance appears in the navigation.

- **Earn points**
  - Finishing a top-level task pays its tier's value (set on the Game page), a per-task override, or a default of 10.
  - Each checked subtask pays a bonus (default 5).
  - Focus time and stopwatch work pay 0.2 points per minute, ticking up live.
- **Spend points on free time**: buy break time at 1 point per minute (all rates are adjustable). Long breaks and Break-mode stopwatch runs use up bought time as they run; a short break right after a full focus session is free.
- **When bought time runs out**, the break pauses with a gentle chime and offers to buy more or go back to work.
- **Fair bookkeeping**: unchecking or undoing a task takes its points back, and every change is recorded in an append-only ledger you can review on the Game page.
- Turn it off and Sugar Rush is a plain to-do list and time log again. Your points and history are kept for when you turn it back on.

### Everywhere, even offline
- One layout for phones (bottom bar and sheets), one for desktop (sidebar and dialogs). Light, dark or follow-system theme.
- Installable as a PWA. Changes made offline are queued and synced once the network is back.
- Full **JSON backup and restore** from the Settings page, including the time log and game data, with a preview before anything is replaced.

## Getting started

### Docker (recommended)

You need Git, Docker and Docker Compose v2.

```bash
git clone https://github.com/Kerosenic/Sugar-Rush.git
cd Sugar-Rush
bash scripts/setup.sh
```

This builds the image and starts Sugar Rush on `http://127.0.0.1:3000`. Data is stored in SQLite inside a Docker named volume.

Copy [`.env.example`](.env.example) to `.env` to change the port or the timezone (`TZ_APP`, which decides when a new day starts for the jar, streaks and the time log), then run `docker compose up -d --wait`.

### Install with a desktop shortcut (no Docker)

You need [Node.js 24 or newer](https://nodejs.org). pnpm is set up for you if it's missing. Get the code with `git clone https://github.com/Kerosenic/Sugar-Rush.git`, or download the ZIP from GitHub (**Code → Download ZIP**) and unzip it somewhere permanent, because the shortcut runs Sugar Rush from that folder.

**Windows**: double-click **`Install-Windows.cmd`** in the Sugar Rush folder. It installs the dependencies, builds the app, starts Sugar Rush in the background on `http://localhost:3080` (local only), and sets it to start by itself when you sign in. The **Sugar Rush** shortcut on your desktop and in the Start menu starts the server if needed and opens that address.

**macOS**: double-click **`Install-macOS.command`** in the Sugar Rush folder. It does the same as the Windows installer: it builds the app, starts Sugar Rush in the background on `http://127.0.0.1:3080` (local only), and sets it to start by itself when you log in. It puts a **Sugar Rush** app in your Applications folder (`~/Applications`) with a shortcut on your desktop; drag it into the Dock if you like. If you downloaded the ZIP and macOS says the installer can't be opened, right-click it and choose **Open** (on macOS 15 or later: **System Settings → Privacy & Security → Open Anyway**). If the Sugar Rush folder is in Desktop, Documents or Downloads, macOS asks once whether Sugar Rush may access it: choose *Allow*. You can also run `bash scripts/install.sh` in a terminal.

**Linux**: in a terminal, from the Sugar Rush folder, run:

```bash
bash scripts/install.sh
```

This adds Sugar Rush to your app menu and desktop. If your desktop asks, choose *Allow Launching*. Opening it starts Sugar Rush in the background on `http://127.0.0.1:3000` (local only) and opens it in your default browser.

On every system the shortcut restarts the server when the code was updated since it started. Sugar Rush picks up your computer's timezone; set `TZ_APP` to override it. Set `PORT` before installing to use a different port.

| | Data and server log |
|---|---|
| Windows | `%LOCALAPPDATA%\Candy` |
| macOS | `~/Library/Application Support/Sugar Rush` |
| Linux | `~/.local/share/sugar-rush` |

- **Update**: `git pull` (or download the new ZIP into the same folder), then run the installer again. Your data is kept.
- **Uninstall**: delete the shortcut(s) and the Sugar Rush folder. On Windows, also delete **Sugar Rush Server** from the Startup folder (`Win+R`, `shell:startup`). On macOS, also delete `~/Applications/Sugar Rush.app` and `~/Library/LaunchAgents/app.sugar-rush.server.plist`. Delete the data folder above as well if you want to remove your tasks.
- **Stop the server**: it keeps running after you close the browser tab, so the next launch is instant. On Windows and macOS it starts again when you sign in. End the `node` process in Task Manager / Activity Monitor, or restart your computer.

Using Docker instead? Open `http://127.0.0.1:3000` in Chrome or Edge and choose **Install Sugar Rush** from the address bar or menu to get a desktop shortcut.

### Security note

Sugar Rush has **no login**: anyone who can reach the port can read and change your data. Keep it bound to `127.0.0.1` (the default). To use it from your phone, put it behind an HTTPS reverse proxy with authentication, `tailscale serve`, or a VPN. See the [deployment runbook](docs/02-runbook.md).

## Documentation

- [Product and data design](docs/01-prd.md): how every feature behaves, including the full game mode rules.
- [Deployment runbook](docs/02-runbook.md): HTTPS, updates, diagnostics and backups.
- [API reference](docs/03-api.md): plug in scripts, timetables or AI agents to read and write tasks and time entries.

## Development

The stack is a Svelte static SPA plus a Node 24 + Hono server using `node:sqlite`, shipped as a single Docker image. You need Node 24 and pnpm 11.

```bash
pnpm --dir server install --frozen-lockfile
pnpm --dir web install --frozen-lockfile

pnpm --dir server dev    # API on :3000
pnpm --dir web dev       # web on :5173, proxies /api
```

On Windows you can double-click `Launch-Live.cmd` instead. It starts both servers in one window with live reload and opens http://localhost:5173. Every file you save shows up right away. It uses a separate database, `%LOCALAPPDATA%\Candy\candy-dev.db`.

Checks and tests:

```bash
pnpm --dir server check
pnpm --dir server test
pnpm --dir web check
pnpm --dir web build
pnpm --dir web exec playwright install chromium
pnpm --dir web test:e2e
```

On NixOS, point Playwright at the system Chromium with `CANDY_CHROMIUM_BIN=$(command -v chromium)`.

- The UI lives in [`web/src/`](web/src/); [`app.css`](web/src/app.css) defines the global colors.
- Tasks, sync, the time log and game logic live in [`server/src/`](server/src/).

## Contributing

Sugar Rush is free and open source. Issues, ideas and pull requests are welcome. Fork it, make it your own, and share what you build.

## Credits

Sugar Rush's main mechanic is its time economy and gamification, though we can inspired by other productivity tools too:
Candy jar visualization is inspired by **Candy** from [lanbinleo](https://github.com/lanbinleo).

## License

[MIT](LICENSE)
