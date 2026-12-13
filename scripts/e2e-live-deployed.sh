#!/usr/bin/env bash
# Full E2E of the "Pose together, live" flow on the DEPLOYED site with two
# real isolated browser sessions (host + guest):
#   create booth -> invite link -> guest joins -> demo photos -> start ->
#   both capture -> couple strip result
set -uo pipefail

SITE="https://booth-for-two-xabl.zai-ai.site"
H() { agent-browser --session host "$@" 2>&1; }
G() { agent-browser --session guest "$@" 2>&1; }

step() { echo ""; echo "=== $* ==="; }

# ---------- host: create the booth ----------
step "HOST: create booth"
H open "$SITE/" | tail -1
sleep 2
H find role button click --name "Pose together, live" | tail -1
sleep 1.5
H find role button click --name "Create a booth" | tail -1
sleep 1.5
H find role textbox fill --name "Your name" "Romeo" | tail -1
H find role button click --name "Open our booth" | tail -1
sleep 5
H snapshot -i | grep -iE 'invite|Copy booth|Cancel' | head -4
LINK=$(H eval 'document.querySelector("input[aria-label=\"Booth invite link\"]")?.value' | tail -1)
LINK=${LINK//\"/}  # strip JSON quotes from the eval result
LINK=${LINK//\'/}  # strip single quotes too
LINK=$(echo "$LINK" | tr -d '\\"' | xargs)
echo "HOST invite link: $LINK"
case "$LINK" in *"booth="*) ;; *) echo "FATAL: no invite link produced"; exit 1;; esac

# ---------- guest: open the invite and join ----------
step "GUEST: join via invite link"
for attempt in 1 2 3; do
  G open "$LINK" | tail -1
  sleep 3
  title=$(G get title 2>/dev/null | tail -1)
  echo "guest attempt $attempt title: $title"
  echo "$title" | grep -q 'Booth for Two' && break
  sleep 3
done
echo "$title" | grep -q 'Booth for Two' || { echo "FATAL: guest page never loaded"; exit 1; }
sleep 2
G snapshot -i | grep -iE 'Join the booth|Invite link' | head -3
G find role textbox fill --name "Your name" "Juliet" | tail -1
G find role button click --name "Join the booth" | tail -1
sleep 4

# ---------- both are in the booth now ----------
step "BOTH: in the booth?"
H snapshot -i | grep -iE 'demo photos|Start for both|Juliet is here' | head -4
G snapshot -i | grep -iE 'demo photos|Start for both|Romeo is here' | head -4

# ---------- demo photos on both (headless has no camera) ----------
step "BOTH: use demo photos"
H find role button click --name "Use demo photos" | tail -1
G find role button click --name "Use demo photos" | tail -1
sleep 2

# ---------- host starts for both ----------
step "HOST: start for both"
H find role button click --name "Start for both of you" | tail -1

# ---------- wait for the session: 4 shots x (5s countdown + ~1.5s) ------
step "waiting for both sessions to finish (polling up to 120s)"
okH=0; okG=0
for i in $(seq 1 60); do
  sleep 2
  if [ "$okH" = "0" ]; then
    t=$(H get text 'body' 2>/dev/null | grep -c 'together-strip' || true)
    [ "${t:-0}" -ge 1 ] && okH=1
  fi
  if [ "$okG" = "0" ]; then
    t=$(G get text 'body' 2>/dev/null | grep -c 'together-strip' || true)
    [ "${t:-0}" -ge 1 ] && okG=1
  fi
  [ "$okH" = "1" ] && [ "$okG" = "1" ] && break
done
echo "host result: $okH, guest result: $okG (after ~$((i*2))s)"

step "HOST result view text"
H get text 'body' 2>/dev/null | grep -oE 'Your together-strip|Romeo|Juliet|miles apart, one booth|Download strip' | sort -u | head -8
step "GUEST result view text"
G get text 'body' 2>/dev/null | grep -oE 'Your together-strip|Romeo|Juliet|miles apart, one booth|Download strip' | sort -u | head -8

step "HOST console errors"
H errors | tail -5
step "GUEST console errors"
G errors | tail -5

if [ "$okH" = "1" ] && [ "$okG" = "1" ]; then
  echo "E2E PASS: live couple flow works end to end on the deployed site"
  exit 0
else
  echo "E2E FAIL"
  exit 1
fi
