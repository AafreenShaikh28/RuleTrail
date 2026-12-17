#!/usr/bin/env bash
# Serve the frontend and the three demo publishers on four local origins.
# Build first: scripts/build_demo.sh && node frontend/build.mjs
# Logs (one JSON line per request, no secrets) go to ${LOG_DIR:-.logs}/.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOG_DIR="${LOG_DIR:-$ROOT/.logs}"
mkdir -p "$LOG_DIR"
S="$ROOT/scripts/serve_static.mjs"
node "$S" "$ROOT/frontend/dist"          --port 8080 --log "$LOG_DIR/frontend.jsonl" &
node "$S" "$ROOT/publishers/state/dist"  --port 8081 --log "$LOG_DIR/state.jsonl" &
node "$S" "$ROOT/publishers/county/dist" --port 8082 --host ::1 --log "$LOG_DIR/county.jsonl" &
node "$S" "$ROOT/publishers/city/dist"   --port 8083 --log "$LOG_DIR/city.jsonl" &
# Open the frontend as app.localhost (served on 127.0.0.1). The runtime mirrors a visitor's
# key into a host-only cookie only on localhost, 127.0.0.1 and [::1]; cookies ignore ports, so a
# frontend opened as 127.0.0.1 would let that cookie reach the city publisher on 127.0.0.1:8083.
echo "Frontend: http://app.localhost:8080/   State: http://localhost:8081/   County: http://[::1]:8082/   City: http://127.0.0.1:8083/"
wait
