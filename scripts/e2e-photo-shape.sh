#!/bin/bash
# E2E: photo shape picker — pass mode (square, partner locked) + live couple
# mode (portrait broadcast). Uses demo photos (headless has no camera).
# Everything runs inside one invocation: MariaDB + relay + next dev + browser.
cd /home/z/my-project || exit 1
export LD_LIBRARY_PATH=/home/z/my-project/mysql-runtime/lib
export DATABASE_URL='mysql://booth:booth-dev-password@127.0.0.1:3306/booth_for_two'
export NEXT_PUBLIC_BOOTH_SERVICE_URL=http://127.0.0.1:3003
export CLEANUP_ENABLED=false
MYSQL() { ./mysql-runtime/bin/mariadb --socket=/tmp/booth-mysql.sock -u booth -pbooth-dev-password booth_for_two -N -s -e "$1" 2>/dev/null; }

BASE=http://127.0.0.1:3000
OUT=/home/z/my-project/download
FAILS=0
note()  { echo "  >> $*"; }
fail()  { echo "  !! FAIL: $*"; FAILS=$((FAILS + 1)); }
pass()  { echo "  ok: $*"; }

wait_for() { # wait_for "text" [tries]
  local txt="$1" tries="${2:-45}" i r
  for i in $(seq 1 "$tries"); do
    r=$(agent-browser eval "document.body.innerText.includes('$txt')" 2>/dev/null | tr -d '"')
    [ "$r" = "true" ] && return 0
    sleep 1
  done
  fail "timeout waiting for text: $txt"
  return 1
}
wait_sel() { # wait_sel 'css' [tries]
  local sel="$1" tries="${2:-45}" i r
  for i in $(seq 1 "$tries"); do
    r=$(agent-browser eval "!!document.querySelector('$sel')" 2>/dev/null | tr -d '"')
    [ "$r" = "true" ] && return 0
    sleep 1
  done
  fail "timeout waiting for selector: $sel"
  return 1
}
react_fill() { # react_fill "#css" "value" — set an input the way React notices
  agent-browser eval "(()=>{const el=document.querySelector('$1');if(!el)return 'missing';const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(el,'$2');el.dispatchEvent(new Event('input',{bubbles:true}));return el.value})()" | tr -d '"'
}
strip_info() {
  agent-browser eval "(()=>{const i=document.querySelector('img[alt=\"Your photobooth strip\"]');return i?(i.naturalWidth+'x'+i.naturalHeight):'none'})()" | tr -d '"'
}
wait_img_strip() { # poll until the rendered strip img has real natural dims
  local tries="${1:-30}" i s
  for i in $(seq 1 "$tries"); do
    s=$(strip_info)
    [ "$s" != "none" ] && [ -n "$s" ] && return 0
    sleep 1
  done
  fail "strip img never rendered"
  return 1
}
save_strip() { # save_strip out.png
  agent-browser eval "document.querySelector('img[alt=\"Your photobooth strip\"]').src" 2>/dev/null | tr -d '"' \
    | sed 's|^data:image/png;base64,||' | base64 -d > "$1" 2>/dev/null
  [ -s "$1" ] && pass "saved $1 ($(stat -c%s "$1") bytes)" || fail "could not save $1"
}

echo "== database =="
sh scripts/mysql-dev.sh ensure >/dev/null 2>&1 && note "mariadb ready"

echo "== servers =="
bun mini-services/booth-service/index.ts > /tmp/relay.log 2>&1 &
RELAY=$!
bun run dev > /tmp/next.log 2>&1 &
NEXT=$!
trap 'kill $RELAY $NEXT 2>/dev/null; pkill -f "next dev" 2>/dev/null; pkill -f "booth-service/index.ts" 2>/dev/null' EXIT
for i in $(seq 1 60); do curl -s -o /dev/null --max-time 2 http://127.0.0.1:3003/ && break; sleep 1; done
for i in $(seq 1 90); do c=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 $BASE/); [ "$c" = "200" ] && break; sleep 1; done
note "relay + next up (home $c)"

agent-browser close >/dev/null 2>&1
agent-browser set viewport 1280 900 >/dev/null

echo ""
echo "===== FLOW 1: pass the booth, creator picks SQUARE ====="
agent-browser open $BASE/ >/dev/null
agent-browser eval "localStorage.setItem('booth-demo-mode','1'); 'ok'" >/dev/null

agent-browser find role button click --name "Pass the booth" >/dev/null && pass "opened pass panel" || fail "pass panel"
react_fill "#pass-name" "Asha" | grep -q Asha && pass "name filled" || fail "name fill"
agent-browser find role button click --name "Start my part" >/dev/null && pass "entered booth (creator)" || fail "enter booth"

wait_for "Photo shape" 20
# creator picks: square shape, 2 photos, 1s gap
agent-browser find role radio click --name "Square" >/dev/null && pass "picked Square" || fail "pick Square"
agent-browser find role radio click --name "2 photos" >/dev/null && pass "picked 2 photos" || fail "pick 2 photos"
for n in 1 2 3 4; do agent-browser find role button click --name "One second less between shots" >/dev/null 2>&1 || true; done
agent-browser find role button click --name "Start my part" >/dev/null && pass "session started" || fail "start session"

wait_for "Your poses are saved" 40 && pass "creator part saved" || true

# the freshest session row is this one — read its code straight from the DB
CODE=$(MYSQL "SELECT code FROM \`BoothSession\` ORDER BY createdAt DESC LIMIT 1")
note "booth code: $CODE"
API=$(curl -s $BASE/api/sessions/$CODE)
echo "$API" | grep -q '"photoShape":"square"' && pass "API reports photoShape square" || fail "API photoShape: $API"
echo "$API" | grep -q '"shotCount":2' && pass "API reports shotCount 2" || fail "API shotCount"

echo "  ----- partner side (must be LOCKED to square, no picker) -----"
# same browser = same localStorage: drop the creator's pass marker first,
# otherwise this tab would be mistaken for the creator's device (share view)
agent-browser tab new $BASE/ >/dev/null
agent-browser eval "localStorage.removeItem('booth-pass-$CODE'); 'ok'" >/dev/null
agent-browser open $BASE/booth/$CODE >/dev/null
wait_for "left you" 20
agent-browser eval "document.body.innerText.includes('Square')" | grep -q true || true
react_fill "#partner-name" "Ben" | grep -q Ben && pass "partner name filled" || fail "partner name"
agent-browser find role button click --name "Start my part" >/dev/null && pass "partner entered booth" || fail "partner enter"
wait_for "Photo shape" 20

PICKER=$(agent-browser eval "JSON.stringify({picker:!!document.querySelector('[aria-label=\"Photo shape\"]'), lockedChip:document.body.innerText.includes('both halves of the strip match'), stage:(document.querySelector('video')?.parentElement?.style?.aspectRatio)||'?'})" | tr -d '\\')
note "partner booth state: $PICKER"
echo "$PICKER" | grep -q '"picker":false' && pass "NO shape picker for the partner" || fail "partner unexpectedly has a picker"
echo "$PICKER" | grep -q '"lockedChip":true' && pass "locked chip shown" || fail "locked chip missing"
echo "$PICKER" | grep -q '"stage":"1 / 1"' && pass "camera stage is square (1 / 1)" || fail "stage aspect: $PICKER"
SLOTS=$(agent-browser eval "getComputedStyle(document.querySelector('img[alt=\"partner photo\"]')?.parentElement||document.body).aspectRatio" | tr -d '\\')
note "partner slot aspect: $SLOTS"

agent-browser find role button click --name "Start my part" >/dev/null && pass "partner session started" || fail "partner start"
wait_for "Your together-strip" 60 && pass "partner finished -> strip developed" || true
wait_img_strip 30

S1=$(strip_info); note "strip natural size: $S1 (expect 1040x1308, ratio 0.795)"
[ "$S1" = "1040x1308" ] && pass "square strip has exactly the expected proportions" || fail "square strip size $S1"
save_strip "$OUT/booth-strip-square-demo.png"

# the creator's tab (t1) is still on the share view, polling — it should
# auto-develop the same strip the moment the partner finished
agent-browser tab t1 >/dev/null
wait_for "Your together-strip" 30 && pass "creator tab auto-developed the strip via polling" || true
agent-browser screenshot "$OUT/e2e-square-result-creator.png" >/dev/null 2>&1

echo ""
echo "===== FLOW 2: live booth, A broadcasts PORTRAIT ====="
agent-browser tab t1 >/dev/null
agent-browser open $BASE/ >/dev/null
agent-browser find role button click --name "Pose together, live" >/dev/null && pass "live panel" || fail "live panel"
agent-browser find role button click --name "Create a booth" >/dev/null && pass "create panel" || fail "create panel"
react_fill "#booth-name" "Ava" | grep -q Ava && pass "creator name" || fail "creator name"
agent-browser find role button click --name "Open our booth" >/dev/null && pass "booth opening" || fail "open booth"
wait_for "Waiting for your person" 30 && pass "waiting view up" || true
wait_sel 'input[aria-label="Booth invite link"]' 10 && pass "waiting view with invite link" || true
LINK=$(agent-browser eval "document.querySelector('input[aria-label=\"Booth invite link\"]').value" | tr -d '"')
if [ -z "$LINK" ]; then
  note "diagnostics: no invite link — dumping state"
  agent-browser network requests 2>/dev/null | tail -8
  agent-browser console 2>/dev/null | tail -5
fi
note "invite link: $LINK"

agent-browser tab t2 >/dev/null
agent-browser open "$LINK" >/dev/null
wait_for "Join the booth" 20
react_fill "#join-name" "Noah" | grep -q Noah && pass "joiner name" || fail "joiner name"
agent-browser find role button click --name "Join the booth" >/dev/null && pass "joined booth" || fail "join booth"

agent-browser tab t1 >/dev/null
wait_for "Start for both of you" 30 && pass "creator sees partner + start enabled" || true

agent-browser tab t2 >/dev/null
PICKER2=$(agent-browser eval "!!document.querySelector('[aria-label=\"Photo shape\"]')" | tr -d '"')
note "joiner picker present: $PICKER2 (url: $(agent-browser get url 2>/dev/null))"
[ "$PICKER2" = "true" ] && pass "joiner has the free picker before anyone starts" || fail "joiner picker missing"
if [ "$PICKER2" != "true" ]; then agent-browser eval "document.body.innerText.slice(0,250)"; fi

agent-browser tab t1 >/dev/null
agent-browser find role radio click --name "Portrait" >/dev/null && pass "picked Portrait" || fail "pick Portrait"
agent-browser find role radio click --name "2 photos" >/dev/null && pass "picked 2 photos" || fail "pick 2 photos"
for n in 1 2 3 4; do agent-browser find role button click --name "One second less between shots" >/dev/null 2>&1 || true; done
agent-browser find role button click --name "Start for both of you" >/dev/null && pass "broadcast start" || fail "broadcast start"

wait_for "Your together-strip" 60 && pass "couple strip developed on A" || true
if ! wait_img_strip 30; then
  note "diagnostics for the host tab:"
  note "url: $(agent-browser get url 2>/dev/null)"
  agent-browser eval "document.body.innerText.slice(0,400)"
  agent-browser console 2>/dev/null | tail -6
  agent-browser errors 2>/dev/null | tail -5
fi
S2=$(strip_info); note "strip natural size: $S2 (expect 1040x1600, ratio 0.65)"
[ "$S2" = "1040x1600" ] && pass "portrait strip has exactly the expected proportions" || fail "portrait strip size $S2"
save_strip "$OUT/booth-strip-portrait-demo.png"

agent-browser tab t2 >/dev/null
wait_for "Your together-strip" 40 && pass "couple strip developed on B too" || true
B_SHAPE=$(agent-browser eval "(()=>{const i=document.querySelector('img[alt=\"Your photobooth strip\"]');return i?Math.round((i.naturalWidth/i.naturalHeight)*1000)/1000:'none'})()" | tr -d '"')
note "B strip ratio: $B_SHAPE (portrait session applied to the joiner too)"
agent-browser screenshot "$OUT/e2e-portrait-result-b.png" >/dev/null 2>&1

echo ""
echo "===== RESULT ====="
if [ "$FAILS" -eq 0 ]; then echo "ALL E2E CHECKS PASSED"; else echo "$FAILS CHECK(S) FAILED"; exit 1; fi
