#!/usr/bin/env bash
# Starts the Sugar Rush server (if it is not already running) and opens it in an app window.
# Used by the desktop shortcut that scripts/install.sh creates on macOS and Linux.
set -euo pipefail

project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
port="${PORT:-3000}"
app_url="http://127.0.0.1:${port}"
health_url="${app_url}/api/health"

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

healthy() {
	if command -v curl >/dev/null 2>&1; then
		curl -fsS --max-time 2 "$health_url" >/dev/null 2>&1
	else
		node -e "fetch(process.argv[1]).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" "$health_url" >/dev/null 2>&1
	fi
}

if ! healthy; then
	command -v node >/dev/null 2>&1 || fail 'Node.js was not found. Install Node 24 from https://nodejs.org and run scripts/install.sh again.'
	[ -f "${project_root}/web/build/index.html" ] || fail 'Sugar Rush is not built yet. Run: bash scripts/install.sh'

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
		if healthy; then
			ready=1
			break
		fi
		sleep 0.5
	done
	[ "$ready" = 1 ] || fail "Sugar Rush did not start. Check whether port ${port} is free. Log: ${log_path}"
fi

# Open in the default browser
if [ "$(uname -s)" = "Darwin" ]; then
	exec open "$app_url"
fi
exec xdg-open "$app_url"
