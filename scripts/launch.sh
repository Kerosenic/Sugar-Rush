#!/usr/bin/env bash
# Starts the Sugar Rush server (if it is not already running) and opens it in the default browser.
# Used by the desktop shortcut that scripts/install.sh creates on macOS and Linux.
set -euo pipefail

project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
first_port="${PORT:-3000}"

if [ "$(uname -s)" = "Darwin" ]; then
	data_root="${HOME}/Library/Application Support/Sugar Rush"
else
	data_root="${XDG_DATA_HOME:-${HOME}/.local/share}/sugar-rush"
fi
log_path="${data_root}/server.log"

# Shortcuts start with a minimal PATH; pick up common Node install locations
export PATH="${PATH}:/usr/local/bin:/opt/homebrew/bin:${HOME}/.local/bin:${HOME}/.volta/bin"
if [ -z "$(command -v node || true)" ] && [ -s "${NVM_DIR:-${HOME}/.nvm}/nvm.sh" ]; then
	# shellcheck disable=SC1091
	. "${NVM_DIR:-${HOME}/.nvm}/nvm.sh" >/dev/null
fi

fail() {
	printf 'Sugar Rush: %s\n' "$1" >&2
	if [ "$(uname -s)" = "Darwin" ]; then
		osascript -e "display alert \"Sugar Rush\" message \"$1\"" >/dev/null 2>&1 || true
	elif command -v notify-send >/dev/null 2>&1; then
		notify-send 'Sugar Rush' "$1" || true
	fi
	exit 1
}

command -v node >/dev/null 2>&1 || fail 'Node.js was not found. Install Node 24 from https://nodejs.org and run scripts/install.sh again.'

# True when the port serves the Sugar Rush web app (not just the API, e.g. a dev server without a build)
is_sugar_rush() {
	node -e "fetch('http://127.0.0.1:'+process.argv[1]+'/',{signal:AbortSignal.timeout(2000)}).then(r=>r.text().then(t=>process.exit(r.ok&&/<!doctype html/i.test(t)&&t.includes('manifest.webmanifest')?0:1))).catch(()=>process.exit(1))" "$1" >/dev/null 2>&1
}

port_in_use() {
	node -e "const s=require('net').connect(+process.argv[1],'127.0.0.1');s.on('connect',()=>process.exit(0));s.on('error',()=>process.exit(1));setTimeout(()=>process.exit(1),2000)" "$1" >/dev/null 2>&1
}

# Reuse a running Sugar Rush, otherwise take the first free port
port=''
free_port=''
for candidate in $(seq "$first_port" $((first_port + 9))); do
	if is_sugar_rush "$candidate"; then
		port="$candidate"
		break
	fi
	if [ -z "$free_port" ] && ! port_in_use "$candidate"; then
		free_port="$candidate"
	fi
done

if [ -z "$port" ]; then
	[ -n "$free_port" ] || fail "Ports ${first_port} to $((first_port + 9)) are all in use. Close other programs using them and try again."
	[ -f "${project_root}/web/build/index.html" ] || fail 'Sugar Rush is not built yet. Run: bash scripts/install.sh'

	port="$free_port"
	mkdir -p "$data_root"
	tz_app="${TZ_APP:-$(node -p 'Intl.DateTimeFormat().resolvedOptions().timeZone')}"
	(
		cd "${project_root}/server"
		NODE_ENV=production HOST=127.0.0.1 PORT="$port" \
			CANDY_DB="${data_root}/candy.db" CANDY_PUBLIC="${project_root}/web/build" TZ_APP="$tz_app" \
			nohup node src/index.ts >"$log_path" 2>&1 &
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
app_url="http://127.0.0.1:${port}"

# Open in the default browser
if [ "$(uname -s)" = "Darwin" ]; then
	exec open "$app_url"
fi
exec xdg-open "$app_url"
