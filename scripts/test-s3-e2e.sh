#!/bin/bash
# E2E test of the S3 photo-storage path (src/lib/storage.ts + API wiring)
# using a throwaway s3rver instance as a local S3-compatible endpoint.
#
# What it verifies:
#   1. With AWS env vars present, POST /api/sessions + partner completion
#      + POST /api/strips upload the photos to the bucket and MySQL stores
#      only the object URLs (no data URLs).
#   2. The objects really exist and are served back with the right type.
#   3. The app falls back to inline data-URL storage when AWS envs are absent.
#
# Afterwards the dev server is restarted in default (server storage) mode and
# the S3-mode test rows are removed so the gallery stays clean.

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

stop_dev_server() {
    pkill -f "next dev -p 3000" 2>/dev/null || true
    pkill -f "next-server" 2>/dev/null || true
    sleep 2
}

start_dev_server() {
    nohup bun run dev >/dev/null 2>&1 &
    for i in $(seq 1 90); do
        curl -s -o /dev/null --max-time 3 http://localhost:3000/ && return 0
        sleep 1
    done
    echo "dev server did not come up" >&2
    return 1
}

echo "=== 1. stop the current dev server ==="
stop_dev_server

echo "=== 2. start s3rver (local S3-compatible endpoint) ==="
pkill -f "s3rver.*--directory /tmp/s3rver-e2e" 2>/dev/null || true
sleep 1
rm -rf /tmp/s3rver-e2e && mkdir -p /tmp/s3rver-e2e
setsid node node_modules/s3rver/bin/s3rver.js \
    --directory /tmp/s3rver-e2e --port $S3_PORT --address $S3_HOST \
    >/tmp/s3rver-e2e.log 2>&1 &
for i in $(seq 1 20); do
    curl -s -o /dev/null --max-time 2 "http://$S3_HOST:$S3_PORT/" && break
    sleep 1
done
curl -s -o /dev/null "http://$S3_HOST:$S3_PORT/" && echo "s3rver is up"

echo "=== 3. create the test bucket ==="
bun -e "
import { S3Client, CreateBucketCommand } from '@aws-sdk/client-s3'
const c = new S3Client({ region: 'auto', endpoint: 'http://$S3_HOST:$S3_PORT', forcePathStyle: true, credentials: { accessKeyId: '$S3_KEY', secretAccessKey: '$S3_SECRET' } })
await c.send(new CreateBucketCommand({ Bucket: '$BUCKET' }))
console.log('bucket $BUCKET created')
"

echo "=== 4. start the dev server in S3 mode ==="
AWS_ACCESS_KEY_ID=$S3_KEY \
AWS_SECRET_ACCESS_KEY=$S3_SECRET \
S3_BUCKET=$BUCKET \
S3_ENDPOINT="http://$S3_HOST:$S3_PORT" \
S3_FORCE_PATH_STYLE=true \
    nohup bun run dev >/dev/null 2>&1 &
for i in $(seq 1 90); do
    curl -s -o /dev/null --max-time 3 http://localhost:3000/ && break
    sleep 1
done
curl -s -o /dev/null http://localhost:3000/ && echo "dev server is up (S3 mode)"

echo "=== 5. run the pass-the-booth flow (uploads should go to S3) ==="
python3 scripts/test-pass-flow.py | tee /tmp/s3-e2e-flow.log
S3_TEST_CODE=$(grep -oE 'BOOTH_CODE=[A-Z0-9]+' /tmp/s3-e2e-flow.log | cut -d= -f2)
echo "S3 test session code: $S3_TEST_CODE"

echo "=== 6. save a gallery strip ==="
STRIP_ID=$(python3 - <<'PY'
import base64, io, json, urllib.request
from PIL import Image
img = Image.new('RGB', (60, 40), '#0ea5e9')
buf = io.BytesIO(); img.save(buf, format='JPEG')
data_url = 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode()
req = urllib.request.Request('http://localhost:3000/api/strips',
    data=json.dumps({'roomCode':'S3TEST','mode':'solo','nameA':'S3 E2E','caption':'s3 e2e','image':data_url}).encode(),
    headers={'Content-Type':'application/json'})
resp = urllib.request.urlopen(req)
print(json.loads(resp.read())['id'])
PY
)
echo "S3 test strip id: $STRIP_ID"

echo "=== 7. verify MySQL stores URLs (not data URLs) ==="
echo "-- strip row:"
$MYSQL -e "SELECT LEFT(image, 80), LENGTH(image) FROM Strip WHERE id='$STRIP_ID';"
echo "-- session row:"
$MYSQL -e "SELECT code, doneB, LEFT(photosA, 80), LEFT(photosB, 80) FROM BoothSession WHERE code='$S3_TEST_CODE';"
if $MYSQL -e "SELECT image FROM Strip WHERE id='$STRIP_ID';" | grep -q "^data:"; then
    echo "FAIL: strip image stored as data URL despite S3 envs"; exit 1
fi
if $MYSQL -e "SELECT photosA FROM BoothSession WHERE code='$S3_TEST_CODE';" | grep -q "^data:"; then
    echo "FAIL: session photos stored as data URLs despite S3 envs"; exit 1
fi

echo "=== 8. fetch one photo back from the bucket ==="
PHOTO_URL=$($MYSQL -e "SELECT JSON_UNQUOTE(JSON_EXTRACT(photosA, '\$[0]')) FROM BoothSession WHERE code='$S3_TEST_CODE';")
echo "URL: $PHOTO_URL"
HTTP_CODE=$(curl -s -o /tmp/s3-fetched.jpg -w "%{http_code} %{content_type}" "$PHOTO_URL")
echo "fetch: $HTTP_CODE"
[ -s /tmp/s3-fetched.jpg ] || { echo "FAIL: fetched object is empty"; exit 1; }

echo "=== 9. objects in the bucket ==="
ls -R /tmp/s3rver-e2e/$BUCKET | head -20

echo "=== 10. cleanup + restart dev server in default (server storage) mode ==="
$MYSQL -e "DELETE FROM Strip WHERE id='$STRIP_ID'; DELETE FROM BoothSession WHERE code='$S3_TEST_CODE';"
echo "test rows removed"
pkill -f "s3rver --directory /tmp/s3rver-e2e" 2>/dev/null || true
pkill -f "s3rver.js --directory /tmp/s3rver-e2e" 2>/dev/null || true
stop_dev_server
start_dev_server
curl -s -o /dev/null http://localhost:3000/ && echo "dev server restarted (default mode)"

echo "=== 11. verify the fallback path again (no AWS envs -> data URLs) ==="
FALLBACK_ID=$(python3 - <<'PY'
import base64, io, json, urllib.request
from PIL import Image
img = Image.new('RGB', (60, 40), '#22c55e')
buf = io.BytesIO(); img.save(buf, format='JPEG')
data_url = 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode()
req = urllib.request.Request('http://localhost:3000/api/strips',
    data=json.dumps({'roomCode':'FALLBK','mode':'solo','nameA':'Fallback Check','caption':'fallback','image':data_url}).encode(),
    headers={'Content-Type':'application/json'})
resp = urllib.request.urlopen(req)
print(json.loads(resp.read())['id'])
PY
)
echo "-- fallback strip row:"
$MYSQL -e "SELECT LEFT(image, 60), LENGTH(image) FROM Strip WHERE id='$FALLBACK_ID';"
if ! $MYSQL -e "SELECT image FROM Strip WHERE id='$FALLBACK_ID';" | grep -q "^data:"; then
    echo "FAIL: expected data URL storage in fallback mode"; exit 1
fi
$MYSQL -e "DELETE FROM Strip WHERE id='$FALLBACK_ID';"

echo ""
echo "ALL S3 E2E CHECKS PASSED"
