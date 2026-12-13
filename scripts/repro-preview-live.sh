#!/usr/bin/env bash
# Reproduce the PREVIEW environment (next dev + relay on 3003 + XTransformPort
# routing) and drive the live-booth flow in a real browser, all in one shot.
set -uo pipefail

ROOT="/home/z/my-project"
T="/tmp/preview-test"
mkdir -p "$T"

# ---- kill any orphans from earlier attempts
pkill -f 'sim-caddy.js' 2>/dev/null; pkill -f 'bun.*index\.ts' 2>/dev/null; pkill -f 'next dev' 2>/dev/null
sleep 1

# ---- boot: relay (3003), next dev (3000), sim-caddy (8181)
(cd "$ROOT/mini-services/booth-service" && bun index.ts > "$T/relay.log" 2>&1) &
RELAY_PID=$!

DATABASE_URL="mysql://booth:booth-dev-password@127.0.0.1:3306/booth_for_two" \
CLEANUP_ENABLED=false \
  bun --bun next dev -p 3000 > "$T/next.log" 2>&1 &
NEXT_PID=$!

node "$ROOT/scripts/sim-caddy.js" > "$T/caddy.log" 2>&1 &
CADDY_PID=$!

cleanup() {
  kill $RELAY_PID $NEXT_PID $CADDY_PID 2>/dev/null
  pkill -f 'sim-caddy.js' 2>/dev/null; pkill -f 'bun.*index\.ts' 2>/dev/null; pkill -f 'next dev' 2>/dev/null
  wait 2>/dev/null
}
trap cleanup EXIT

# ---- wait for readiness
up=0
for i in $(seq 1 90); do
  code=$(curl -s -o /dev/null -w '%{http_code}' -m 3 http://127.0.0.1:8181/ || true)
  [ "$code" = "200" ] && { up=1; break; }
  sleep 1
done
echo "== stack up: $up (after ${i}s, / -> $code)"
[ "$up" = "1" ] || { echo "STACK FAILED"; tail -5 "$T/next.log"; exit 1; }

# ---- browser flow: exactly what the user did (single toggle clicks!)
echo "== browser: open + click through"
agent-browser open http://127.0.0.1:8181/ >/dev/null 2>&1
sleep 2
agent-browser find role button click --name "Pose together, live" 2>&1 | tail -1
sleep 2
agent-browser find role button click --name "Create a booth" 2>&1 | tail -1
sleep 2
agent-browser find role textbox fill --name "Your name" "Romeo" 2>&1 | tail -1
agent-browser find role button click --name "Open our booth" 2>&1 | tail -1
sleep 9   # ack timeout is 8s — wait past it to catch the failure mode
echo "== browser state after clicking (invite view = success / error = bug):"
agent-browser snapshot -i 2>&1 | grep -iE 'invite|copy|cancel|reach|try again|Opening|error' | head -8
echo "== full page text (trimmed):"
agent-browser get text 'body' 2>/dev/null | head -c 600; echo
echo "== relay log:"
cat "$T/relay.log"
echo "== browser console (tail):"
agent-browser console 2>&1 | tail -6
