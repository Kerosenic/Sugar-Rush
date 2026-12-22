#!/bin/bash
# Double-click to install Sugar Rush and create a desktop shortcut on macOS.
cd -- "$(dirname -- "$0")" || exit 1
if bash scripts/install.sh; then
	status=0
else
	status=$?
	printf '\nInstallation failed. See the message above.\n'
fi
printf '\n'
read -n 1 -s -r -p 'Press any key to close this window.'
printf '\n'
exit "$status"
