#!/usr/bin/env python3
"""Degraded-mode repro: create a completed pass-the-booth session over HTTP,
then (outside this script) the photo files are deleted from disk to simulate
"photo files missing on the server" — the user's reported production symptom.

Steps here:
  1. Build 4 small REAL JPEGs (PIL) as data URLs — same builders as pass_flow.py.
  2. POST /api/sessions {name:"Dee", photos:[p1,p2], gapSeconds:1, shotCount:2} -> code
  3. POST /api/sessions/CODE/partner {name:"Roy", photos:[p3,p4]} -> 201
  4. GET /api/sessions/CODE -> status "complete" + photo URLs (printed for later curl)
Prints the code at the end.
"""
import base64
import io
import json
import sys
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3000"

try:
    from PIL import Image
except ImportError:
    print("PIL is required", file=sys.stderr)
    sys.exit(1)


def jpeg_bytes(hex_color: str, size=(96, 72), quality=85) -> bytes:
    """Real JPEG bytes (starts ff d8 ff), solid color, >100 bytes."""
    img = Image.new("RGB", size, hex_color)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=quality)
    return buf.getvalue()


def data_url(mime: str, payload: bytes) -> str:
    return f"data:{mime};base64," + base64.b64encode(payload).decode("ascii")


def request(method: str, path: str, body=None):
    url = BASE + path
    data = None
    headers = {}
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        resp = urllib.request.urlopen(req, timeout=30)
        raw = resp.read()
        status = resp.status
        resp.close()
    except urllib.error.HTTPError as e:
        raw = e.read()
        status = e.code
    return status, raw


# Step 0: build the four small real JPEGs
p1 = jpeg_bytes("#e11d48")  # red    (creator photo 1)
p2 = jpeg_bytes("#3b82f6")  # blue   (creator photo 2)
p3 = jpeg_bytes("#10b981")  # green  (partner photo 1)
p4 = jpeg_bytes("#f59e0b")  # orange (partner photo 2)
for name, payload in [("p1", p1), ("p2", p2), ("p3", p3), ("p4", p4)]:
    assert payload[:3] == b"\xff\xd8\xff" and len(payload) >= 100, name
    print(f"  {name}: image/jpeg {len(payload)} bytes magic=OK")

photos_a = [data_url("image/jpeg", p1), data_url("image/jpeg", p2)]
photos_b = [data_url("image/jpeg", p3), data_url("image/jpeg", p4)]

# Step 1: create the session (creator side A)
print("\n== Step 1: POST /api/sessions (create as Dee, shotCount=2) ==")
status, raw = request("POST", "/api/sessions",
                      body={"name": "Dee", "photos": photos_a, "gapSeconds": 1, "shotCount": 2})
print(f"  status={status} body={raw.decode()}")
assert status == 201, f"expected 201, got {status}"
code = json.loads(raw)["code"]

# Step 2: partner completes
print(f"\n== Step 2: POST /api/sessions/{code}/partner (Roy) ==")
status, raw = request("POST", f"/api/sessions/{code}/partner",
                      body={"name": "Roy", "photos": photos_b})
print(f"  status={status} body={raw.decode()}")
assert status == 201, f"expected 201, got {status}"

# Step 3: fetch the complete session (photo URLs for the degraded curl test)
print(f"\n== Step 3: GET /api/sessions/{code} (complete) ==")
status, raw = request("GET", f"/api/sessions/{code}")
print(f"  status={status}")
complete = json.loads(raw)
print(json.dumps(complete, indent=2))
assert complete.get("status") == "complete", complete.get("status")

print("\n" + "=" * 60)
print(f"BOOTH_CODE={code}")
print(f"photosA={json.dumps(complete.get('photosA'))}")
print(f"photosB={json.dumps(complete.get('photosB'))}")
print("=" * 60)
