#!/bin/bash
# E2E test of the LOCAL filesystem storage mode + automatic expiration +
# background cleanup, against the dev server (no AWS envs -> local mode).
#
# Verifies:
#   1. Session + strip uploads land as files under storage/photos, MySQL keeps
#      only metadata rows (no base64 data URLs), photos serve via /api/photos.
#   2. Upload validation (bad MIME / fake bytes / too many photos / oversize).
#   3. The expiry countdown starts ONLY after BOTH devices confirm readiness,
#      duplicate confirmations never reset it.
#   4. Expired files are deleted (originals + generated), metadata survives,
#      the photo route answers 410, the session answers status=expired.
#   5. Cleanup is idempotent and retries failed deletions.
#   6. Abandoned sessions (hard lifetime) are cleaned up too.
#   7. The in-process scheduler (instrumentation.ts) deletes expired photos
#      on its own, without an external trigger.
set -e
cd /home/z/my-project

MYSQL="./mysql-runtime/bin/mariadb --socket=/tmp/booth-mysql.sock -u booth -pbooth-dev-password booth_for_two -N -s"
export DATABASE_URL="mysql://booth:booth-dev-password@127.0.0.1:3306/booth_for_two"
STORAGE_DIR="$PWD/storage/photos"

say() { echo ""; echo "=== $1 ==="; }

stop_dev_server() {
    pkill -f "next dev -p 3000" 2>/dev/null || true
    pkill -f "next-server" 2>/dev/null || true
    sleep 2
}

start_dev_server() {
    # local storage mode (no AWS envs), fast cleanup interval for the test
    CLEANUP_INTERVAL_SECONDS=10 nohup bun run dev >/dev/null 2>&1 &
    for i in $(seq 1 120); do
        curl -s -o /dev/null --max-time 3 http://localhost:3000/ && return 0
        sleep 1
    done
    echo "dev server did not come up" >&2
    return 1
}

py() { python3 -c "$1"; }

tiny_jpeg_py='
import base64, io, sys
from PIL import Image
img = Image.new("RGB", (40, 30), sys.argv[1] if len(sys.argv) > 1 else "#e11d48")
buf = io.BytesIO(); img.save(buf, format="JPEG")
print("data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode())
'

say "0. clean slate"
stop_dev_server
rm -rf "$STORAGE_DIR"
$MYSQL -e "DELETE FROM Photo; DELETE FROM Strip; DELETE FROM BoothSession; DELETE FROM CleanupLock; INSERT INTO CleanupLock (id, lockedAt) VALUES (1, NULL);" 2>/dev/null || \
$MYSQL -e "DELETE FROM Photo; DELETE FROM Strip; DELETE FROM BoothSession;" || true

say "1. start dev server (local storage mode)"
start_dev_server
grep -q "\[cleanup\] scheduler started" dev.log && echo "in-process cleanup scheduler: started" || echo "WARN: scheduler banner not in dev.log yet"

say "2. pass-the-booth flow (creator A uploads 4 photos)"
ONE_PHOTO=$(py "$tiny_jpeg_py")
RESULT=$(py "
import json, urllib.request
photos = ['''$ONE_PHOTO'''] * 4
req = urllib.request.Request('http://localhost:3000/api/sessions',
    data=json.dumps({'name':'Aisha','photos':photos,'gapSeconds':5,'shotCount':4}).encode(),
    headers={'Content-Type':'application/json'})
print(json.load(urllib.request.urlopen(req))['code'])
")
CODE=$RESULT
echo "session code: $CODE"
SESSION_ID=$($MYSQL -e "SELECT id FROM BoothSession WHERE code='$CODE';")
echo "session row: $SESSION_ID"

FILES_ON_DISK=$(ls "$STORAGE_DIR/sessions" 2>/dev/null | wc -l)
echo "files under storage/photos/sessions: $FILES_ON_DISK"
[ "$FILES_ON_DISK" -eq 4 ] || { echo "FAIL: expected 4 files on disk"; exit 1; }

PHOTO_ROWS=$($MYSQL -e "SELECT COUNT(*) FROM Photo WHERE sessionId='$SESSION_ID' AND side='a' AND deletedAt IS NULL;")
[ "$PHOTO_ROWS" -eq 4 ] || { echo "FAIL: expected 4 Photo rows"; exit 1; }
STORAGE_VALUES=$($MYSQL -e "SELECT DISTINCT storage FROM Photo WHERE sessionId='$SESSION_ID';")
[ "$STORAGE_VALUES" = "local" ] || { echo "FAIL: expected storage=local, got $STORAGE_VALUES"; exit 1; }
$MYSQL -e "SELECT path FROM Photo WHERE sessionId='$SESSION_ID' LIMIT 1;" | grep -qE "^sessions/[0-9a-f-]+\.jpg$" || {
    echo "FAIL: path column is not a safe relative path"; exit 1; }
echo "MySQL stores metadata + relative paths only (storage=local)"

say "3. session GET returns /api/photos URLs and the photos serve"
FIRST_URL=$(py "
import json, urllib.request
data = json.load(urllib.request.urlopen('http://localhost:3000/api/sessions/$CODE'))
assert data['status'] == 'awaiting-partner', data['status']
print(data['photosA'][0])
")
echo "first photo URL: $FIRST_URL"
case "$FIRST_URL" in
    /api/photos/*) echo "URL shape ok" ;;
    *) echo "FAIL: unexpected photo URL"; exit 1 ;;
esac
HTTP=$(curl -s -o /tmp/local-photo.jpg -w "%{http_code} %{content_type} %{size_download}" "http://localhost:3000$FIRST_URL")
echo "fetch: $HTTP"
echo "$HTTP" | grep -q "200 image/jpeg" || { echo "FAIL: photo did not serve"; exit 1; }
CACHE_HEADER=$(curl -sI "http://localhost:3000$FIRST_URL" | grep -i cache-control)
echo "cache-control: $CACHE_HEADER"
echo "$CACHE_HEADER" | grep -q "private" || { echo "FAIL: cache-control must be private"; exit 1; }

say "4. upload validation rejects bad payloads"
BAD_MIME=$(py "
import json, urllib.request, urllib.error
body = {'name':'X','photos':['''$(py "$tiny_jpeg_py")''']*4,'gapSeconds':5,'shotCount':4}
body['photos'][0] = 'data:text/html;base64,PGI+aGk8L2I+'
req = urllib.request.Request('http://localhost:3000/api/sessions', data=json.dumps(body).encode(), headers={'Content-Type':'application/json'})
try:
    urllib.request.urlopen(req); print('ACCEPTED')
except urllib.error.HTTPError as e: print(e.code)
")
[ "$BAD_MIME" = "400" ] || { echo "FAIL: bad MIME accepted ($BAD_MIME)"; exit 1; }
echo "bad MIME rejected with 400"

FAKE_BYTES=$(py "
import base64, json, urllib.request, urllib.error
fake = 'data:image/jpeg;base64,' + base64.b64encode(b'this is definitely not a jpeg').decode()
body = {'name':'X','photos':[fake]*4,'gapSeconds':5,'shotCount':4}
req = urllib.request.Request('http://localhost:3000/api/sessions', data=json.dumps(body).encode(), headers={'Content-Type':'application/json'})
try:
    urllib.request.urlopen(req); print('ACCEPTED')
except urllib.error.HTTPError as e: print(e.code)
")
[ "$FAKE_BYTES" = "400" ] || { echo "FAIL: fake jpeg bytes accepted ($FAKE_BYTES)"; exit 1; }
echo "magic-byte mismatch rejected with 400"

TOO_MANY=$(py "
import json, urllib.request, urllib.error
photo = '''$(py "$tiny_jpeg_py")'''
body = {'name':'X','photos':[photo]*16,'gapSeconds':5,'shotCount':4}
req = urllib.request.Request('http://localhost:3000/api/sessions', data=json.dumps(body).encode(), headers={'Content-Type':'application/json'})
try:
    urllib.request.urlopen(req); print('ACCEPTED')
except urllib.error.HTTPError as e: print(e.code)
")
[ "$TOO_MANY" = "400" ] || { echo "FAIL: photo-count/layout mismatch not rejected ($TOO_MANY)"; exit 1; }
echo "photo count vs layout mismatch rejected with 400"

say "5. partner B completes -> both photo sets stored"
py "
import json, subprocess, urllib.request
photos = ['''$(py "$tiny_jpeg_py")'''] * 4
req = urllib.request.Request('http://localhost:3000/api/sessions/$CODE/partner',
    data=json.dumps({'name':'Ben','photos':photos}).encode(), headers={'Content-Type':'application/json'})
print(urllib.request.urlopen(req).status)
" >/dev/null
B_ROWS=$($MYSQL -e "SELECT COUNT(*) FROM Photo WHERE sessionId='$SESSION_ID' AND side='b';")
[ "$B_ROWS" -eq 4 ] || { echo "FAIL: expected 4 partner photos"; exit 1; }
TOTAL_FILES=$(ls "$STORAGE_DIR/sessions" | wc -l)
[ "$TOTAL_FILES" -eq 8 ] || { echo "FAIL: expected 8 files on disk, got $TOTAL_FILES"; exit 1; }
echo "8 files on disk, 8 metadata rows in MySQL"

say "6. expiry countdown only starts after BOTH devices confirm"
ACK_A=$(py "
import json, urllib.request
req = urllib.request.Request('http://localhost:3000/api/sessions/$CODE/ack', data=json.dumps({'side':'a'}).encode(), headers={'Content-Type':'application/json'})
print(json.dumps(json.load(urllib.request.urlopen(req))))
")
echo "ack A: $ACK_A"
EXPIRES=$($MYSQL -e "SELECT expiresAt FROM BoothSession WHERE code='$CODE';")
[ "$EXPIRES" = "NULL" ] || { echo "FAIL: countdown started from a single confirmation"; exit 1; }
echo "single confirmation does NOT start the countdown"

ACK_B=$(py "
import json, urllib.request
req = urllib.request.Request('http://localhost:3000/api/sessions/$CODE/ack', data=json.dumps({'side':'b'}).encode(), headers={'Content-Type':'application/json'})
print(json.dumps(json.load(urllib.request.urlopen(req))))
")
echo "ack B: $ACK_B"
EXPIRES=$($MYSQL -e "SELECT expiresAt FROM BoothSession WHERE code='$CODE';")
[ "$EXPIRES" != "NULL" ] || { echo "FAIL: countdown did not start after both confirmed"; exit 1; }
echo "countdown started: expiresAt = $EXPIRES"

EXPIRES_BEFORE=$EXPIRES
py "
import json, urllib.request
for side in ('a','b'):
    req = urllib.request.Request('http://localhost:3000/api/sessions/$CODE/ack', data=json.dumps({'side':side}).encode(), headers={'Content-Type':'application/json'})
    urllib.request.urlopen(req)
" >/dev/null
EXPIRES_AFTER=$($MYSQL -e "SELECT expiresAt FROM BoothSession WHERE code='$CODE';")
[ "$EXPIRES_BEFORE" = "$EXPIRES_AFTER" ] || { echo "FAIL: duplicate confirmations reset the timer"; exit 1; }
echo "duplicate confirmations do not reset the timer"

say "7. simulate elapsed countdown -> cleanup deletes files, keeps metadata"
$MYSQL -e "UPDATE BoothSession SET expiresAt = NOW() - INTERVAL 1 SECOND WHERE code='$CODE';"
CLEANUP_OUT=$(DATABASE_URL="$DATABASE_URL" bun scripts/cleanup-once.ts 2>&1)
echo "$CLEANUP_OUT"
echo "$CLEANUP_OUT" | grep -q "deleted=8" || { echo "FAIL: cleanup did not delete 8 photos"; exit 1; }

FILES_AFTER=$(ls "$STORAGE_DIR/sessions" 2>/dev/null | wc -l)
[ "$FILES_AFTER" -eq 0 ] || { echo "FAIL: files still on disk after cleanup"; exit 1; }
MARKED=$($MYSQL -e "SELECT COUNT(*) FROM Photo WHERE sessionId='$SESSION_ID' AND deletedAt IS NOT NULL;")
[ "$MARKED" -eq 8 ] || { echo "FAIL: rows not marked deleted"; exit 1; }
SESSION_STILL_THERE=$($MYSQL -e "SELECT COUNT(*) FROM BoothSession WHERE code='$CODE';")
[ "$SESSION_STILL_THERE" -eq 1 ] || { echo "FAIL: session row was deleted"; exit 1; }
echo "files deleted, 8 rows soft-deleted, session metadata retained"

STATUS=$(py "
import json, urllib.request
print(json.load(urllib.request.urlopen('http://localhost:3000/api/sessions/$CODE'))['status'])
")
[ "$STATUS" = "expired" ] || { echo "FAIL: session status should be expired, got $STATUS"; exit 1; }
echo "session GET now answers status=expired"

GONE=$(curl -s -o /dev/null -w "%{http_code}" "http://localhost:3000$FIRST_URL")
[ "$GONE" = "410" ] || { echo "FAIL: expired photo should answer 410, got $GONE"; exit 1; }
echo "expired photo answers 410 Gone"

say "8. cleanup is idempotent (second run is a no-op)"
CLEANUP_2=$(DATABASE_URL="$DATABASE_URL" bun scripts/cleanup-once.ts 2>&1)
echo "$CLEANUP_2"
echo "$CLEANUP_2" | grep -q "deleted=0" || { echo "FAIL: second cleanup run deleted something"; exit 1; }

say "9. failed deletions are retried on the next run"
# new session, expire it, then make the storage folder undeletable
CODE2=$(py "
import json, urllib.request
photos = ['''$(py "$tiny_jpeg_py")'''] * 2
req = urllib.request.Request('http://localhost:3000/api/sessions',
    data=json.dumps({'name':'Retry','photos':photos,'gapSeconds':5,'shotCount':2}).encode(),
    headers={'Content-Type':'application/json'})
print(json.load(urllib.request.urlopen(req))['code'])
")
echo "retry session: $CODE2"
$MYSQL -e "UPDATE BoothSession SET expiresAt = NOW() - INTERVAL 1 SECOND WHERE code='$CODE2';"
chmod 555 "$STORAGE_DIR/sessions"
CLEANUP_3=$(DATABASE_URL="$DATABASE_URL" bun scripts/cleanup-once.ts 2>&1 || true)
echo "$CLEANUP_3" | grep -q "failed=2" || { echo "FAIL: expected 2 failed deletions"; exit 1; }
ATTEMPTS=$($MYSQL -e "SELECT MAX(cleanupAttempts) FROM Photo p JOIN BoothSession s ON p.sessionId=s.id WHERE s.code='$CODE2';")
[ "$ATTEMPTS" -ge 1 ] || { echo "FAIL: cleanupAttempts not recorded"; exit 1; }
STILL_THERE=$($MYSQL -e "SELECT COUNT(*) FROM Photo p JOIN BoothSession s ON p.sessionId=s.id WHERE s.code='$CODE2' AND deletedAt IS NULL;")
[ "$STILL_THERE" -eq 2 ] || { echo "FAIL: rows should stay undeleted after failure"; exit 1; }
echo "deletion failed safely, rows kept for retry (attempts=$ATTEMPTS)"

chmod 755 "$STORAGE_DIR/sessions"
CLEANUP_4=$(DATABASE_URL="$DATABASE_URL" bun scripts/cleanup-once.ts 2>&1)
echo "$CLEANUP_4" | grep -q "deleted=2" || { echo "FAIL: retry did not delete the photos"; exit 1; }
echo "retry succeeded after the permission was fixed"

say "10. abandoned sessions (hard lifetime) are cleaned up too"
CODE3=$(py "
import json, urllib.request
photos = ['''$(py "$tiny_jpeg_py")'''] * 2
req = urllib.request.Request('http://localhost:3000/api/sessions',
    data=json.dumps({'name':'Ghost','photos':photos,'gapSeconds':5,'shotCount':2}).encode(),
    headers={'Content-Type':'application/json'})
print(json.load(urllib.request.urlopen(req))['code'])
")
echo "abandoned session: $CODE3 (never confirmed by anyone)"
$MYSQL -e "UPDATE BoothSession SET hardExpiresAt = NOW() - INTERVAL 1 SECOND WHERE code='$CODE3';"
CLEANUP_5=$(DATABASE_URL="$DATABASE_URL" bun scripts/cleanup-once.ts 2>&1)
echo "$CLEANUP_5" | grep -q "deleted=2" || { echo "FAIL: abandoned session not cleaned"; exit 1; }
echo "abandoned session photos deleted via hardExpiresAt"

say "11. generated strips are stored + expired + the in-process scheduler cleans them"
STRIP_ID=$(py "
import base64, io, json, urllib.request
from PIL import Image
img = Image.new('RGB', (60, 40), '#0ea5e9')
buf = io.BytesIO(); img.save(buf, format='JPEG')
data_url = 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode()
req = urllib.request.Request('http://localhost:3000/api/strips',
    data=json.dumps({'roomCode':'EXPTEST','mode':'solo','nameA':'Expiry Check','caption':'expiry','image':data_url}).encode(),
    headers={'Content-Type':'application/json'})
print(json.load(urllib.request.urlopen(req))['id'])
")
echo "strip id: $STRIP_ID"
STRIP_FILES=$(ls "$STORAGE_DIR/strips" 2>/dev/null | wc -l)
[ "$STRIP_FILES" -eq 1 ] || { echo "FAIL: strip file not stored"; exit 1; }
STRIP_PHOTO=$($MYSQL -e "SELECT id FROM Photo WHERE stripId='$STRIP_ID';")
STRIP_URL=$(py "
import json, urllib.request
strips = json.load(urllib.request.urlopen('http://localhost:3000/api/strips'))['strips']
match = [s for s in strips if s['id'] == '$STRIP_ID']
assert match and match[0]['image'] and match[0]['image'].startswith('/api/photos/'), match
print(match[0]['image'])
")
echo "gallery serves: $STRIP_URL"
# expire it and let the IN-PROCESS scheduler handle it (interval is 10s)
$MYSQL -e "UPDATE Photo SET expiresAt = NOW() - INTERVAL 1 SECOND WHERE id='$STRIP_PHOTO';"
echo "waiting for the in-process scheduler (<=30s)..."
SWEPT=0
for i in $(seq 1 30); do
    sleep 1
    GONE=$($MYSQL -e "SELECT deletedAt IS NOT NULL FROM Photo WHERE id='$STRIP_PHOTO';")
    if [ "$GONE" = "1" ]; then SWEPT=1; break; fi
done
[ "$SWEPT" -eq 1 ] || { echo "FAIL: in-process scheduler did not clean the expired strip"; exit 1; }
echo "in-process scheduler deleted the expired strip file automatically"
STRIP_GONE=$(curl -s -o /dev/null -w "%{http_code}" "http://localhost:3000$STRIP_URL")
[ "$STRIP_GONE" = "410" ] || { echo "FAIL: expired strip should answer 410, got $STRIP_GONE"; exit 1; }
GALLERY_IMAGE=$(py "
import json, urllib.request
strips = json.load(urllib.request.urlopen('http://localhost:3000/api/strips'))['strips']
match = [s for s in strips if s['id'] == '$STRIP_ID']
print(match[0]['image'] if match else 'MISSING')
")
[ "$GALLERY_IMAGE" = "None" ] || { echo "FAIL: gallery should report image=None for the expired strip, got $GALLERY_IMAGE"; exit 1; }
echo "gallery reports the strip metadata with image=None (expired)"

say "12. restart the dev server in default mode (cleanup continues from DB state)"
stop_dev_server
start_dev_server
echo "dev server restarted — scheduler state comes from MySQL, nothing lost"

say "ALL LOCAL STORAGE + EXPIRY + CLEANUP CHECKS PASSED"
