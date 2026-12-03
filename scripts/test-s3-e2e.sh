#!/bin/bash
# E2E test of the S3-compatible storage mode using a throwaway s3rver
# instance as the object-storage endpoint.
#
# Verifies:
#   1. With the S3 env vars present, session + partner + strip uploads go to
#      the bucket and MySQL stores ONLY object keys + metadata (no URLs, no
#      base64) — and no local copies of the files are created.
#   2. Photos are served through the authenticated app route, streaming from
#      the bucket.
#   3. The expiry countdown (both devices confirm) + cleanup delete the
#      objects from the bucket while the metadata rows survive.
set -e
cd /home/z/my-project

S3_HOST=127.0.0.1
S3_PORT=9000
BUCKET=booth-photos-test
# s3rver only accepts its hardcoded dummy credentials
S3_KEY=S3RVER
S3_SECRET=S3RVER
MYSQL="./mysql-runtime/bin/mariadb --socket=/tmp/booth-mysql.sock -u booth -pbooth-dev-password booth_for_two -N -s"
export DATABASE_URL="mysql://booth:booth-dev-password@127.0.0.1:3306/booth_for_two"
STORAGE_DIR="$PWD/storage/photos"

say() { echo ""; echo "=== $1 ==="; }

stop_dev_server() {
    pkill -f "next dev -p 3000" 2>/dev/null || true
    pkill -f "next-server" 2>/dev/null || true
    sleep 2
}

start_dev_server_s3() {
    AWS_ACCESS_KEY_ID=$S3_KEY \
    AWS_SECRET_ACCESS_KEY=$S3_SECRET \
    S3_BUCKET=$BUCKET \
    S3_ENDPOINT="http://$S3_HOST:$S3_PORT" \
    S3_FORCE_PATH_STYLE=true \
    CLEANUP_ENABLED=false \
        nohup bun run dev >/dev/null 2>&1 &
    for i in $(seq 1 120); do
        curl -s -o /dev/null --max-time 3 http://localhost:3000/ && return 0
        sleep 1
    done
    echo "dev server did not come up" >&2
    return 1
}

py() { python3 -c "$1"; }

# authoritative object count via the S3 API (s3rver splits one object into
# several on-disk files, so counting files would over-count)
s3_count() {
    bun -e "
import { S3Client, ListObjectsV2Command } from '@aws-sdk/client-s3'
const c = new S3Client({ region: 'auto', endpoint: 'http://$S3_HOST:$S3_PORT', forcePathStyle: true, credentials: { accessKeyId: '$S3_KEY', secretAccessKey: '$S3_SECRET' } })
const r = await c.send(new ListObjectsV2Command({ Bucket: '$BUCKET', Prefix: '$1' }))
console.log(r.KeyCount ?? 0)
"
}

say "1. stop the current dev server, clean slate"
stop_dev_server
rm -rf "$STORAGE_DIR"
$MYSQL -e "DELETE FROM Photo; DELETE FROM Strip; DELETE FROM BoothSession;" || true

say "2. start s3rver (local S3-compatible endpoint)"
pkill -f "s3rver.*--directory /tmp/s3rver-e2e" 2>/dev/null || true
sleep 1
rm -rf /tmp/s3rver-e2e && mkdir -p /tmp/s3rver-e2e
setsid node node_modules/s3rver/bin/s3rver.js \
    --directory /tmp/s3rver-e2e --port $S3_PORT --address $S3_HOST \
    --silent \
    >/tmp/s3rver-e2e.log 2>&1 &
for i in $(seq 1 20); do
    curl -s -o /dev/null --max-time 2 "http://$S3_HOST:$S3_PORT/" && break
    sleep 1
done
curl -s -o /dev/null "http://$S3_HOST:$S3_PORT/" && echo "s3rver is up"

say "3. create the test bucket"
bun -e "
import { S3Client, CreateBucketCommand } from '@aws-sdk/client-s3'
const c = new S3Client({ region: 'auto', endpoint: 'http://$S3_HOST:$S3_PORT', forcePathStyle: true, credentials: { accessKeyId: '$S3_KEY', secretAccessKey: '$S3_SECRET' } })
await c.send(new CreateBucketCommand({ Bucket: '$BUCKET' }))
console.log('bucket $BUCKET created')
"

say "4. start the dev server in S3 mode"
start_dev_server_s3
curl -s -o /dev/null http://localhost:3000/ && echo "dev server is up (S3 mode)"

say "5. pass-the-booth flow (uploads must go to the bucket)"
ONE_PHOTO=$(py "
import base64, io
from PIL import Image
img = Image.new('RGB', (40, 30), '#e11d48')
buf = io.BytesIO(); img.save(buf, format='JPEG')
print('data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode())
")
CODE=$(py "
import json, urllib.request
photos = ['''$ONE_PHOTO'''] * 4
req = urllib.request.Request('http://localhost:3000/api/sessions',
    data=json.dumps({'name':'Aisha','photos':photos,'gapSeconds':5,'shotCount':4}).encode(),
    headers={'Content-Type':'application/json'})
print(json.load(urllib.request.urlopen(req))['code'])
")
echo "S3 test session code: $CODE"
SESSION_ID=$($MYSQL -e "SELECT id FROM BoothSession WHERE code='$CODE';")

STORAGE_VALUES=$($MYSQL -e "SELECT DISTINCT storage FROM Photo WHERE sessionId='$SESSION_ID';")
[ "$STORAGE_VALUES" = "s3" ] || { echo "FAIL: expected storage=s3, got $STORAGE_VALUES"; exit 1; }
KEY=$($MYSQL -e "SELECT path FROM Photo WHERE sessionId='$SESSION_ID' LIMIT 1;")
echo "$KEY" | grep -qE "^sessions/[0-9a-f-]+\.jpg$" || { echo "FAIL: path is not an object key: $KEY"; exit 1; }
if $MYSQL -e "SELECT path FROM Photo WHERE sessionId='$SESSION_ID';" | grep -qE "^(data:|https?://)"; then
    echo "FAIL: DB stores inline data or URLs instead of object keys"; exit 1
fi
echo "MySQL stores object keys only (storage=s3)"

OBJECTS=$(s3_count sessions/)
[ "$OBJECTS" -eq 4 ] || { echo "FAIL: expected 4 objects in the bucket, got $OBJECTS"; exit 1; }
LOCAL_COPIES=$(ls "$STORAGE_DIR/sessions" 2>/dev/null | wc -l)
[ "$LOCAL_COPIES" -eq 0 ] || { echo "FAIL: local copies were created in S3 mode"; exit 1; }
echo "4 objects in the bucket, no local copies"

say "6. partner completes + photos serve through the authenticated route"
py "
import json, urllib.request
photos = ['''$ONE_PHOTO'''] * 4
req = urllib.request.Request('http://localhost:3000/api/sessions/$CODE/partner',
    data=json.dumps({'name':'Ben','photos':photos}).encode(), headers={'Content-Type':'application/json'})
urllib.request.urlopen(req)
" >/dev/null
TOTAL_OBJECTS=$(s3_count sessions/)
[ "$TOTAL_OBJECTS" -eq 8 ] || { echo "FAIL: expected 8 objects after partner upload"; exit 1; }

FIRST_URL=$(py "
import json, urllib.request
data = json.load(urllib.request.urlopen('http://localhost:3000/api/sessions/$CODE'))
print(data['photosA'][0])
")
case "$FIRST_URL" in
    /api/photos/*) echo "photo URL: $FIRST_URL (app route, not a bucket URL)" ;;
    *) echo "FAIL: unexpected photo URL: $FIRST_URL"; exit 1 ;;
esac
HTTP=$(curl -s -o /tmp/s3-fetched.jpg -w "%{http_code} %{content_type} %{size_download}" "http://localhost:3000$FIRST_URL")
echo "fetch via app route: $HTTP"
echo "$HTTP" | grep -q "200 image/jpeg" || { echo "FAIL: photo did not serve from the bucket"; exit 1; }

say "7. gallery strip upload goes to the bucket too"
STRIP_ID=$(py "
import base64, io, json, urllib.request
from PIL import Image
img = Image.new('RGB', (60, 40), '#0ea5e9')
buf = io.BytesIO(); img.save(buf, format='JPEG')
data_url = 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode()
req = urllib.request.Request('http://localhost:3000/api/strips',
    data=json.dumps({'roomCode':'S3TEST','mode':'solo','nameA':'S3 E2E','caption':'s3 e2e','image':data_url}).encode(),
    headers={'Content-Type':'application/json'})
print(json.load(urllib.request.urlopen(req))['id'])
")
echo "S3 test strip id: $STRIP_ID"
STRIP_OBJECTS=$(s3_count strips/)
[ "$STRIP_OBJECTS" -eq 1 ] || { echo "FAIL: strip object not uploaded"; exit 1; }

say "8. both devices confirm -> countdown -> cleanup deletes the objects"
py "
import json, urllib.request
for side in ('a','b'):
    req = urllib.request.Request('http://localhost:3000/api/sessions/$CODE/ack', data=json.dumps({'side':side}).encode(), headers={'Content-Type':'application/json'})
    urllib.request.urlopen(req)
" >/dev/null
EXPIRES=$($MYSQL -e "SELECT expiresAt IS NOT NULL FROM BoothSession WHERE code='$CODE';")
[ "$EXPIRES" = "1" ] || { echo "FAIL: countdown did not start after both acks"; exit 1; }
$MYSQL -e "UPDATE BoothSession SET expiresAt = NOW() - INTERVAL 1 SECOND WHERE code='$CODE';"

# cleanup-once runs OUTSIDE the app process — it must pick the same env
CLEANUP_OUT=$(AWS_ACCESS_KEY_ID=$S3_KEY AWS_SECRET_ACCESS_KEY=$S3_SECRET S3_BUCKET=$BUCKET \
    S3_ENDPOINT="http://$S3_HOST:$S3_PORT" S3_FORCE_PATH_STYLE=true \
    DATABASE_URL="$DATABASE_URL" bun scripts/cleanup-once.ts 2>&1)
echo "$CLEANUP_OUT"
echo "$CLEANUP_OUT" | grep -q "backend=s3" || { echo "FAIL: cleanup did not run in s3 backend mode"; exit 1; }
echo "$CLEANUP_OUT" | grep -q "deleted=8" || { echo "FAIL: cleanup did not delete 8 session photos"; exit 1; }

SESSION_OBJECTS=$(s3_count sessions/)
[ "$SESSION_OBJECTS" -eq 0 ] || { echo "FAIL: objects remain in the bucket after cleanup"; exit 1; }
MARKED=$($MYSQL -e "SELECT COUNT(*) FROM Photo WHERE sessionId='$SESSION_ID' AND deletedAt IS NOT NULL;")
[ "$MARKED" -eq 8 ] || { echo "FAIL: photo rows not marked deleted"; exit 1; }
SESSION_ALIVE=$($MYSQL -e "SELECT COUNT(*) FROM BoothSession WHERE code='$CODE';")
[ "$SESSION_ALIVE" -eq 1 ] || { echo "FAIL: session metadata was deleted"; exit 1; }
echo "8 objects deleted from the bucket, metadata retained"

GONE=$(curl -s -o /dev/null -w "%{http_code}" "http://localhost:3000$FIRST_URL")
[ "$GONE" = "410" ] || { echo "FAIL: expired photo should answer 410, got $GONE"; exit 1; }
echo "expired photo answers 410 Gone through the app route"

say "9. cleanup + fallback restart in default (local) mode"
stop_dev_server
pkill -f "s3rver --directory /tmp/s3rver-e2e" 2>/dev/null || true
pkill -f "s3rver.js --directory /tmp/s3rver-e2e" 2>/dev/null || true
$MYSQL -e "DELETE FROM Photo; DELETE FROM Strip; DELETE FROM BoothSession;"
echo "test rows removed"

say "ALL S3 STORAGE E2E CHECKS PASSED"
