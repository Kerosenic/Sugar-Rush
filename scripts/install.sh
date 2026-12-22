#!/usr/bin/env bash
# Installs Sugar Rush on macOS or Linux without Docker and creates a desktop shortcut.
# On macOS it also starts the server now and at every login, like the Windows installer.
# Usage: bash scripts/install.sh (on macOS you can double-click Install-macOS.command instead)
set -euo pipefail

project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
launcher="${project_root}/scripts/launch.sh"
icon_png="${project_root}/web/static/icon-512.png"

step() { printf '\033[35m==> %s\033[0m\n' "$1"; }
die() { printf 'Error: %s\n' "$1" >&2; exit 1; }

# 1. Prerequisites: Node 24+ and pnpm
step 'Checking Node.js'
command -v node >/dev/null 2>&1 || die 'Node.js was not found. Install Node 24 or newer from https://nodejs.org, then run this installer again.'
node_major="$(node -p 'parseInt(process.versions.node)')"
[ "$node_major" -ge 24 ] || die "Node ${node_major} is installed, but Sugar Rush needs Node 24 or newer."

step 'Checking pnpm'
if ! command -v pnpm >/dev/null 2>&1; then
	corepack enable pnpm >/dev/null 2>&1 || true
	command -v pnpm >/dev/null 2>&1 || npm install --global pnpm@11
fi

# 2. Dependencies and frontend build
cd "$project_root"
step 'Installing server dependencies'
pnpm --dir server install --frozen-lockfile
step 'Installing web dependencies'
pnpm --dir web install --frozen-lockfile
step 'Building the web app'
pnpm --dir web build
chmod +x "$launcher"

# 3. Shortcuts (and on macOS, starting at login)
if [ "$(uname -s)" = "Darwin" ]; then
	port="${PORT:-3080}"
	app_dir="${HOME}/Applications/Sugar Rush.app"
	desktop_link="${HOME}/Desktop/Sugar Rush.app"
	agent_plist="${HOME}/Library/LaunchAgents/app.sugar-rush.server.plist"
	node_dir="$(dirname -- "$(command -v node)")"

	step 'Creating the app'
	rm -rf "$app_dir"
	mkdir -p "${app_dir}/Contents/MacOS" "${app_dir}/Contents/Resources"
	# Apps opened from Finder or at login get a minimal PATH, so remember where Node is.
	# --background (used at login) only starts the server; otherwise it also opens the app.
	{
		printf '#!/bin/bash\n'
		printf 'export PATH=%q:"$PATH"\n' "$node_dir"
		if [ -n "${PORT:-}" ]; then printf 'export PORT=%q\n' "$PORT"; fi
		printf 'if [ "${1:-}" = --background ]; then exec /bin/bash %q; fi\n' "$launcher"
		printf 'exec /bin/bash %q --open\n' "$launcher"
	} >"${app_dir}/Contents/MacOS/Sugar Rush"
	chmod +x "${app_dir}/Contents/MacOS/Sugar Rush"
	cat >"${app_dir}/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleName</key><string>Sugar Rush</string>
	<key>CFBundleDisplayName</key><string>Sugar Rush</string>
	<key>CFBundleIdentifier</key><string>app.sugar-rush.launcher</string>
	<key>CFBundleExecutable</key><string>Sugar Rush</string>
	<key>CFBundleIconFile</key><string>AppIcon</string>
	<key>CFBundlePackageType</key><string>APPL</string>
	<key>CFBundleVersion</key><string>1</string>
	<key>LSUIElement</key><true/>
</dict>
</plist>
EOF
	# Icon (best effort: needs the built-in sips and iconutil tools)
	if command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
		iconset="$(mktemp -d)/AppIcon.iconset"
		mkdir -p "$iconset"
		for size in 16 32 128 256 512; do
			sips -z "$size" "$size" "$icon_png" --out "${iconset}/icon_${size}x${size}.png" >/dev/null
			double=$((size * 2))
			if [ "$double" -le 512 ]; then sips -z "$double" "$double" "$icon_png" --out "${iconset}/icon_${size}x${size}@2x.png" >/dev/null; fi
		done
		iconutil -c icns "$iconset" -o "${app_dir}/Contents/Resources/AppIcon.icns" || true
	fi
	printf '    %s\n' "$app_dir"

	# Desktop shortcut. Older installs put the app itself there; replace it with a link.
	rm -rf "$desktop_link"
	ln -s "$app_dir" "$desktop_link"
	printf '    %s\n' "$desktop_link"

	# Start the server at login by opening the app in the background. Going through the app (not
	# bash directly) lets macOS ask once for access if the Sugar Rush folder is in Desktop,
	# Documents or Downloads, instead of silently blocking it.
	step 'Starting Sugar Rush automatically at login'
	xml_escape() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
	mkdir -p "$(dirname -- "$agent_plist")"
	cat >"$agent_plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>app.sugar-rush.server</string>
	<key>ProgramArguments</key>
	<array>
		<string>/usr/bin/open</string>
		<string>-g</string>
		<string>$(xml_escape "$app_dir")</string>
		<string>--args</string>
		<string>--background</string>
	</array>
	<key>RunAtLoad</key><true/>
</dict>
</plist>
EOF
	printf '    %s\n' "$agent_plist"

	# Start (or restart, when the code changed) the server now so the shortcut works right away
	step 'Starting Sugar Rush'
	"${app_dir}/Contents/MacOS/Sugar Rush" --background || die 'Sugar Rush could not be started.'

	installed_msg="Sugar Rush is installed and running at http://127.0.0.1:${port}"
	shortcut_hint='Double-click "Sugar Rush" on your desktop or in Applications to open it. The server starts by itself when you log in.'
	data_hint="${HOME}/Library/Application Support/Sugar Rush"
else
	step 'Creating shortcuts'
	apps_dir="${XDG_DATA_HOME:-${HOME}/.local/share}/applications"
	mkdir -p "$apps_dir"
	entry="${apps_dir}/sugar-rush.desktop"
	cat >"$entry" <<EOF
[Desktop Entry]
Type=Application
Name=Sugar Rush
Comment=To-do list, time log and candy jar
Exec="${launcher}" --open
Icon=${icon_png}
Terminal=false
Categories=Office;Utility;
StartupNotify=false
EOF
	chmod +x "$entry"
	printf '    %s\n' "$entry"

	desktop_dir="$(xdg-user-dir DESKTOP 2>/dev/null || true)"
	desktop_dir="${desktop_dir:-${HOME}/Desktop}"
	if [ -d "$desktop_dir" ]; then
		cp "$entry" "${desktop_dir}/sugar-rush.desktop"
		chmod +x "${desktop_dir}/sugar-rush.desktop"
		# GNOME only launches desktop files that are marked trusted
		gio set "${desktop_dir}/sugar-rush.desktop" metadata::trusted true >/dev/null 2>&1 || true
		printf '    %s\n' "${desktop_dir}/sugar-rush.desktop"
	fi
	installed_msg='Sugar Rush is installed.'
	shortcut_hint='Start "Sugar Rush" from your desktop or app menu. If your desktop asks, choose "Allow Launching".'
	data_hint="${XDG_DATA_HOME:-${HOME}/.local/share}/sugar-rush"
fi

printf '\n\033[32m%s\033[0m\n%s\n' "$installed_msg" "$shortcut_hint"
printf 'Your data is stored in %s\n' "$data_hint"
