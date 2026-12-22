#!/usr/bin/env bash
# Starts the Sugar Rush server in the background if it is not already running.
# Used by the shortcuts and the macOS login item that scripts/install.sh creates.
# Pass --open to also open the app in the default browser.
set -euo pipefail

project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
open_app=0
[ "${1:-}" = "--open" ] && open_app=1

if [ "$(uname -s)" = "Darwin" ]; then
	is_mac=1
	data_root="${HOME}/Library/Application Support/Sugar Rush"
	# Fixed port so the app always opens the same address (3000 is left to the dev server)
	first_port="${PORT:-3080}"
	last_port="$first_port"
	install_hint='double-click Install-macOS.command in the Sugar Rush folder'
else
	is_mac=0
	data_root="${XDG_DATA_HOME:-${HOME}/.local/share}/sugar-rush"
	first_port="${PORT:-3000}"
	last_port=$((first_port + 9))
	install_hint='run: bash scripts/install.sh'
fi
log_path="${data_root}/server.log"
pid_file="${data_root}/server.pid"

# Shortcuts start with a minimal PATH; pick up common Node install locations
export PATH="${PATH}:/usr/local/bin:/opt/homebrew/bin:${HOME}/.local/bin:${HOME}/.volta/bin"
if [ -z "$(command -v node || true)" ] && [ -s "${NVM_DIR:-${HOME}/.nvm}/nvm.sh" ]; then
	# shellcheck disable=SC1091
	. "${NVM_DIR:-${HOME}/.nvm}/nvm.sh" >/dev/null
fi

fail() {
	printf 'Sugar Rush: %s\n' "$1" >&2
	if [ "$is_mac" = 1 ]; then
		osascript -e 'on run argv' -e 'display alert "Sugar Rush" message (item 1 of argv)' -e 'end run' "$1" >/dev/null 2>&1 || true
	elif command -v notify-send >/dev/null 2>&1; then
		notify-send 'Sugar Rush' "$1" || true
	fi
	exit 1
}

command -v node >/dev/null 2>&1 || fail "Node.js was not found. Install Node 24 from https://nodejs.org, then ${install_hint}."

# True when the port serves the Sugar Rush web app (not just the API, e.g. a dev server without a build)
is_sugar_rush() {
	node -e "fetch('http://127.0.0.1:'+process.argv[1]+'/',{signal:AbortSignal.timeout(2000)}).then(r=>r.text().then(t=>process.exit(r.ok&&/<!doctype html/i.test(t)&&t.includes('manifest.webmanifest')?0:1))).catch(()=>process.exit(1))" "$1" >/dev/null 2>&1
}

port_in_use() {
	node -e "const s=require('net').connect(+process.argv[1],'127.0.0.1');s.on('connect',()=>process.exit(0));s.on('error',()=>process.exit(1));setTimeout(()=>process.exit(1),2000)" "$1" >/dev/null 2>&1
}

# A server started before the code or build last changed still runs the old code against the new
# web build (e.g. after a git pull and reinstall), so the API rejects what the page sends. Stop the
# server this script started (its pid file is as old as the process) so it restarts below.
stop_stale_server() {
	[ -f "$pid_file" ] || return 0
	local pid
	pid="$(cat "$pid_file" 2>/dev/null || true)"
	case "$pid" in '' | *[!0-9]*) return 0 ;; esac
	if ! kill -0 "$pid" 2>/dev/null; then
		rm -f "$pid_file"
		return 0
	fi
	case "$(ps -p "$pid" -o comm= 2>/dev/null || true)" in *node*) ;; *) return 0 ;; esac
	local changed
	changed="$(find "${project_root}/server/src" "${project_root}/web/build/index.html" -newer "$pid_file" -print 2>/dev/null | head -n 1 || true)"
	[ -n "$changed" ] || return 0
	kill "$pid" 2>/dev/null || true
	for _ in $(seq 1 40); do
		kill -0 "$pid" 2>/dev/null || break
		sleep 0.25
	done
	rm -f "$pid_file"
}

stop_stale_server

# Reuse a running Sugar Rush, otherwise take the first free port
port=''
free_port=''
for candidate in $(seq "$first_port" "$last_port"); do
	if is_sugar_rush "$candidate"; then
		port="$candidate"
		break
	fi
	if [ -z "$free_port" ] && ! port_in_use "$candidate"; then
		free_port="$candidate"
	fi
done

if [ -z "$port" ]; then
	if [ -z "$free_port" ]; then
		if [ "$first_port" = "$last_port" ]; then
			fail "Port ${first_port} is used by another program, so Sugar Rush cannot start. Close that program and try again, or set the PORT environment variable and install again."
		fi
		fail "Ports ${first_port} to ${last_port} are all in use. Close other programs using them and try again."
	fi
	[ -f "${project_root}/web/build/index.html" ] || fail "Sugar Rush is not built yet. To build it, ${install_hint}."

	port="$free_port"
	mkdir -p "$data_root"
	# The local IANA timezone decides when a new day starts for the jar, streaks and the time log
	tz_app="${TZ_APP:-$(node -p 'Intl.DateTimeFormat().resolvedOptions().timeZone')}"
	(
		cd "${project_root}/server"
		NODE_ENV=production HOST=127.0.0.1 PORT="$port" \
			CANDY_DB="${data_root}/candy.db" CANDY_PUBLIC="${project_root}/web/build" TZ_APP="$tz_app" \
			nohup node src/index.ts >"$log_path" 2>&1 &
		printf '%s\n' "$!" >"$pid_file"
	)

	ready=0
	for _ in $(seq 1 60); do
		if is_sugar_rush "$port"; then
			ready=1
			break
		fi
		sleep 0.5
	done
	[ "$ready" = 1 ] || fail "Sugar Rush did not start on port ${port}. Log: ${log_path}"
fi

[ "$open_app" = 1 ] || exit 0

# Open in the default browser
app_url="http://127.0.0.1:${port}"
if [ "$is_mac" = 1 ]; then
	exec open "$app_url"
fi
exec xdg-open "$app_url"
