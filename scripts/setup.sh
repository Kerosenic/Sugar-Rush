#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname -- "${BASH_SOURCE[0]}")/.."

docker compose version >/dev/null
docker build -t candy:latest .
docker compose up -d --no-build --wait
printf 'Candy is running. Loopback address: http://127.0.0.1:%s\n' "${PORT:-3000}"
printf 'There is no login. Keep it on the loopback or put an authenticating proxy in front.\n'
