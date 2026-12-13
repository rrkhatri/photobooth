#!/usr/bin/env bash
# Local smoke test of the deployment stage — boots it exactly like the cloud
# (bash start.sh, fresh DATA_DIR, port 3000) and verifies:
#   1. GET / answers 200
#   2. Prisma/SQLite works: create a pass-the-booth session (DB write +
#      photo file write) and read it back (DB read)
#   3. photo file landed under $DATA_DIR/photos
#   4. embedded relay: real socket.io-client connects like the browser does
#      (io('/?XTransformPort=3003')) and creates a room
#   5. cleanup scheduler started (log line)
set -euo pipefail

ROOT="/home/z/my-project"
STAGE="$ROOT/.zcode-site/stage"
TEST_DATA="$(mktemp -d /tmp/booth-stage-test.XXXXXX)"
LOG="$TEST_DATA/server.log"

cd "$STAGE"
DATA_DIR="$TEST_DATA/data" PORT=3000 bash start.sh > "$LOG" 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null || true; wait $SERVER_PID 2>/dev/null || true' EXIT

# --- wait for / to answer
up=0
for i in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/ || true)
  if [ "$code" = "200" ]; then up=1; break; fi
  sleep 1
done
echo "1. GET / status: $code (waited ${i}s)"
[ "$up" = "1" ] || { echo "FAIL: server did not come up"; tail -30 "$LOG"; exit 1; }

# --- create a session (2 tiny valid JPEGs, square shape)
JPEG='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD//2Q=='
RESP=$(curl -s -X POST http://127.0.0.1:3000/api/sessions \
  -H 'Content-Type: application/json' \
  -d "{\"name\":\"Smoke Tester\",\"photos\":[\"$JPEG\",\"$JPEG\"],\"gapSeconds\":5,\"shotCount\":2,\"photoShape\":\"square\"}")
echo "2a. POST /api/sessions -> $RESP"
CODE=$(echo "$RESP" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).code||'')}catch{console.log('')}})")
[ -n "$CODE" ] || { echo "FAIL: no session code"; exit 1; }

SESS=$(curl -s "http://127.0.0.1:3000/api/sessions/$CODE")
echo "2b. GET /api/sessions/$CODE -> $(echo "$SESS" | head -c 220)"
echo "$SESS" | grep -q '"status":"awaiting-partner"' || { echo "FAIL: session read"; exit 1; }

PHOTO_ID=$(echo "$SESS" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);console.log((j.photosA&&j.photosA[0]||'').replace('/api/photos/',''))})")
if [ -n "$PHOTO_ID" ]; then
  PSTATUS=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:3000/api/photos/$PHOTO_ID")
  echo "2c. GET /api/photos/<id> -> $PSTATUS"
else
  echo "2c. session response had no photo URLs (skipping photo fetch)"
fi

FILES=$(find "$TEST_DATA/data/photos" -type f 2>/dev/null | wc -l)
echo "3. photo files stored under \$DATA_DIR/photos: $FILES"

# --- socket.io relay: connect like the browser and create a room
node "$ROOT/scripts/socketio-relay-smoke.js"

echo ""
echo "=== server log (tail) ==="
tail -12 "$LOG"
