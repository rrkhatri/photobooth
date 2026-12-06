#!/usr/bin/env python3
"""Reproduce the "pass the booth" session flow end-to-end over HTTP.

Steps covered (against http://127.0.0.1:3000):
  1. Build 2 creator photos + 2 partner photos as REAL image data URLs
     (3 JPEGs of distinct solid colors + 1 PNG), >= 100 bytes each.
  2. POST /api/sessions {name:"Ada", photos, gapSeconds:3, shotCount:2} -> 201 + {code}
  3. GET  /api/sessions/CODE -> status "awaiting-partner", photosA (2 URLs)
  4. Download photosA URLs -> status/content-type/length + byte-compare
  5. POST /api/sessions/CODE/partner {name:"Linus", photos} -> 201
  6. GET  /api/sessions/CODE -> status "complete", photosA + photosB, names,
     completedAt, expiresAt null
  7. Download ALL 4 URLs -> status/content-type/length + byte-compare
  8. POST /api/sessions/CODE/ack {"side":"a"} then {"side":"b"} -> readyA/readyB/expiresAt
  9. GET all 4 URLs again after both acks -> still 200
 10. Print a summary table of every request.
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
    Image = None

# --------------------------------------------------------------------------
# Real image builders (PIL preferred)
# --------------------------------------------------------------------------


def jpeg_bytes(hex_color: str, size=(96, 72), quality=85) -> bytes:
    """Real JPEG bytes (starts ff d8 ff), solid color, >100 bytes."""
    if Image is None:
        raise RuntimeError("PIL is required to build JPEGs")
    img = Image.new("RGB", size, hex_color)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=quality)
    return buf.getvalue()


def png_bytes(hex_color: str, size=(96, 72)) -> bytes:
    """Real PNG bytes (starts 89 50 4e 47 0d 0a 1a 0a), solid color."""
    if Image is None:
        raise RuntimeError("PIL is required to build PNGs")
    img = Image.new("RGB", size, hex_color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def data_url(mime: str, payload: bytes) -> str:
    return f"data:{mime};base64," + base64.b64encode(payload).decode("ascii")


# --------------------------------------------------------------------------
# HTTP helpers
# --------------------------------------------------------------------------

RESULTS = []  # rows for the final summary table
FAILURES = []


def request(method: str, path: str, body=None, note=""):
    """Perform a request, record it, return (status, headers, raw_bytes)."""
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
        status, hdrs = resp.status, dict(resp.headers)
        resp.close()
    except urllib.error.HTTPError as e:
        raw = e.read()
        status, hdrs = e.code, dict(e.headers)
    RESULTS.append(
        {
            "method": method,
            "path": path,
            "status": status,
            "content_type": hdrs.get("Content-Type", "-"),
            "content_length_hdr": hdrs.get("Content-Length", "-"),
            "bytes": len(raw),
            "note": note,
        }
    )
    return status, hdrs, raw


def check(cond: bool, msg: str):
    print(("  OK   " if cond else "  FAIL ") + msg)
    if not cond:
        FAILURES.append(msg)


# --------------------------------------------------------------------------
# Step 0: build the four distinct real images
# --------------------------------------------------------------------------
print("== Step 0: build photos ==")
p1 = jpeg_bytes("#e11d48")   # red-ish JPEG (creator photo 1)
p2 = jpeg_bytes("#3b82f6")   # blue    JPEG (creator photo 2)
p3 = jpeg_bytes("#10b981")   # green   JPEG (partner photo 1)
p4 = png_bytes("#f59e0b")    # orange  PNG  (partner photo 2)

for name, payload, mime in [("p1", p1, "image/jpeg"), ("p2", p2, "image/jpeg"),
                            ("p3", p3, "image/jpeg"), ("p4", p4, "image/png")]:
    if mime == "image/jpeg":
        magic_ok = payload[:3] == b"\xff\xd8\xff"
    else:
        magic_ok = payload[:8] == b"\x89PNG\r\n\x1a\n"
    print(f"  {name}: {mime} {len(payload)} bytes magic={'OK' if magic_ok else 'BAD'}")
    check(magic_ok and len(payload) >= 100, f"{name} is a real {mime} >= 100 bytes")

photos_a = [data_url("image/jpeg", p1), data_url("image/jpeg", p2)]
photos_b = [data_url("image/jpeg", p3), data_url("image/png", p4)]
originals = [p1, p2, p3, p4]

# --------------------------------------------------------------------------
# Step 1: create the session (creator side A)
# --------------------------------------------------------------------------
print("\n== Step 1: POST /api/sessions (create as Ada, shotCount=2) ==")
status, hdrs, raw = request(
    "POST",
    "/api/sessions",
    body={"name": "Ada", "photos": photos_a, "gapSeconds": 3, "shotCount": 2},
    note="create session",
)
print(f"  status={status} body={raw.decode()}")
check(status == 201, f"expected 201, got {status}")
created = json.loads(raw)
code = created.get("code", "")
check(isinstance(code, str) and len(code) == 4, f"code is 4 chars: {code!r}")

# --------------------------------------------------------------------------
# Step 2: status while awaiting partner
# --------------------------------------------------------------------------
print(f"\n== Step 2: GET /api/sessions/{code} (awaiting) ==")
status, hdrs, raw = request("GET", f"/api/sessions/{code}", note="awaiting status")
awaiting_body = raw.decode()
print(awaiting_body)
awaiting = json.loads(awaiting_body)
check(status == 200, f"expected 200, got {status}")
check(awaiting.get("status") == "awaiting-partner", f"status={awaiting.get('status')!r}")
check(awaiting.get("nameA") == "Ada", f"nameA={awaiting.get('nameA')!r}")
photos_a_urls = awaiting.get("photosA") or []
check(len(photos_a_urls) == 2, f"photosA has 2 URLs: {len(photos_a_urls)}")
check(all(isinstance(u, str) and u.startswith("/api/photos/") for u in photos_a_urls),
      "photosA entries look like /api/photos/<id> URLs")

# --------------------------------------------------------------------------
# Step 3: download creator photos, byte-compare
# --------------------------------------------------------------------------
print("\n== Step 3: download photosA and byte-compare ==")
for i, url in enumerate(photos_a_urls):
    status, hdrs, raw = request("GET", url, note=f"download photosA[{i}] (pre-complete)")
    match = raw == originals[i]
    print(f"  photosA[{i}] -> {status} {hdrs.get('Content-Type')} "
          f"hdr-len={hdrs.get('Content-Length')} actual={len(raw)} match={match}")
    check(status == 200, f"photosA[{i}] status 200, got {status}")
    check(match, f"photosA[{i}] byte-for-byte identical to uploaded p{i+1}")

# --------------------------------------------------------------------------
# Step 4: partner completes
# --------------------------------------------------------------------------
print(f"\n== Step 4: POST /api/sessions/{code}/partner (Linus) ==")
status, hdrs, raw = request(
    "POST", f"/api/sessions/{code}/partner",
    body={"name": "Linus", "photos": photos_b},
    note="partner completes",
)
print(f"  status={status} body={raw.decode()}")
check(status == 201, f"expected 201, got {status}")

# --------------------------------------------------------------------------
# Step 5: status complete
# --------------------------------------------------------------------------
print(f"\n== Step 5: GET /api/sessions/{code} (complete) ==")
status, hdrs, raw = request("GET", f"/api/sessions/{code}", note="complete status")
complete_body = raw.decode()
print(complete_body)
complete = json.loads(complete_body)
check(status == 200, f"expected 200, got {status}")
check(complete.get("status") == "complete", f"status={complete.get('status')!r}")
check(complete.get("nameA") == "Ada" and complete.get("nameB") == "Linus",
      f"names: {complete.get('nameA')!r}/{complete.get('nameB')!r}")
photos_a_urls2 = complete.get("photosA") or []
photos_b_urls = complete.get("photosB") or []
check(len(photos_a_urls2) == 2, f"photosA len={len(photos_a_urls2)}")
check(len(photos_b_urls) == 2, f"photosB len={len(photos_b_urls)}")
check(complete.get("completedAt") is not None, "completedAt present")
check(complete.get("expiresAt") is None,
      f"expiresAt null before acks: {complete.get('expiresAt')!r}")

# URLs must be stable across the two GETs
check(photos_a_urls2 == photos_a_urls, "photosA URLs unchanged between GETs")

# --------------------------------------------------------------------------
# Step 6: download all 4, byte-compare
# --------------------------------------------------------------------------
print("\n== Step 6: download all 4 photos and byte-compare ==")
all_urls = photos_a_urls2 + photos_b_urls
for i, url in enumerate(all_urls):
    status, hdrs, raw = request("GET", url, note=f"download photo #{i+1} (complete)")
    match = raw == originals[i]
    print(f"  photo#{i+1} ({url}) -> {status} {hdrs.get('Content-Type')} "
          f"hdr-len={hdrs.get('Content-Length')} actual={len(raw)} match={match}")
    check(status == 200, f"photo#{i+1} status 200, got {status}")
    check(match, f"photo#{i+1} byte-for-byte identical to original")

# --------------------------------------------------------------------------
# Step 7: acks
# --------------------------------------------------------------------------
print(f"\n== Step 7: POST /api/sessions/{code}/ack a then b ==")
status, hdrs, raw = request("POST", f"/api/sessions/{code}/ack",
                            body={"side": "a"}, note="ack side a")
print(f"  ack a: {status} {raw.decode()}")
ack_a = json.loads(raw)
check(status == 200, f"ack a 200, got {status}")
check(ack_a.get("readyA") is True and ack_a.get("readyB") is False,
      f"ack a: readyA={ack_a.get('readyA')} readyB={ack_a.get('readyB')}")
check(ack_a.get("expiresAt") is None,
      f"ack a: expiresAt={ack_a.get('expiresAt')!r} (no countdown yet)")

status, hdrs, raw = request("POST", f"/api/sessions/{code}/ack",
                            body={"side": "b"}, note="ack side b")
print(f"  ack b: {status} {raw.decode()}")
ack_b = json.loads(raw)
check(status == 200, f"ack b 200, got {status}")
check(ack_b.get("readyA") is True and ack_b.get("readyB") is True,
      f"ack b: readyA={ack_b.get('readyA')} readyB={ack_b.get('readyB')}")
check(ack_b.get("expiresAt") is not None,
      f"ack b: expiresAt={ack_b.get('expiresAt')!r} (countdown started)")

# --------------------------------------------------------------------------
# Step 8: all 4 URLs still 200 after both acks
# --------------------------------------------------------------------------
print("\n== Step 8: re-download all 4 photos after both acks ==")
for i, url in enumerate(all_urls):
    status, hdrs, raw = request("GET", url, note=f"re-download photo #{i+1} (post-acks)")
    match = raw == originals[i]
    print(f"  photo#{i+1} -> {status} {hdrs.get('Content-Type')} actual={len(raw)} match={match}")
    check(status == 200, f"post-ack photo#{i+1} still 200, got {status}")
    check(match, f"post-ack photo#{i+1} still byte-identical")

# --------------------------------------------------------------------------
# Step 9: summary table
# --------------------------------------------------------------------------
print("\n" + "=" * 110)
print("REQUEST SUMMARY")
print("=" * 110)
w = (7, 48, 7, 26, 10, 8, 34)
print(f"{'METHOD':<{w[0]}} {'PATH':<{w[1]}} {'STATUS':<{w[2]}} {'CONTENT-TYPE':<{w[3]}} "
      f"{'HDR-LEN':<{w[4]}} {'BYTES':<{w[5]}} {'NOTE':<{w[6]}}")
print("-" * 110)
for r in RESULTS:
    print(f"{r['method']:<{w[0]}} {r['path'][:46]:<{w[1]}} {r['status']:<{w[2]}} "
          f"{r['content_type'][:24]:<{w[3]}} {str(r['content_length_hdr']):<{w[4]}} "
          f"{r['bytes']:<{w[5]}} {r['note'][:32]:<{w[6]}}")

print(f"\nBOOTH_CODE={code}")
print(f"photosA={json.dumps(photos_a_urls2)}")
print(f"photosB={json.dumps(photos_b_urls)}")
print(f"ack_a_body={json.dumps(ack_a)}")
print(f"ack_b_body={json.dumps(ack_b)}")
print(f"awaiting_body={awaiting_body}")
print(f"complete_body={complete_body}")

print()
if FAILURES:
    print(f"RESULT: {len(FAILURES)} FAILURE(S):")
    for f in FAILURES:
        print("  - " + f)
    sys.exit(1)
print("RESULT: ALL CHECKS PASSED")
