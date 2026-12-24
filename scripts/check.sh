#!/bin/sh
set -eu
export PORT=8181
export DEMO_FILE="$(mktemp -d)/browser.db"
node server.js --demo &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
sleep 1
node scripts/smoke.js
