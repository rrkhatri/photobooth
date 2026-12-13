"""E2E test of the pass-the-booth flow: create session as A, complete as B.

Covers the newer features too:
- a 6-photo layout (shotCount=6) instead of the classic 4
- the partner sees the creator's photos (photosA) while the booth is still
  awaiting their part — the "match the vibe" preview
- a square photo shape (photoShape=square): the creator picks it once and the
  partner's photos are taken in the same shape
"""
import base64
import io
import json
import urllib.request

# tiny 30x30 JPEGs as data URLs (solid colors, square like the declared
# photoShape) — the API just stores strings
COLORS_A = ["#e11d48", "#f59e0b", "#10b981", "#3b82f6", "#f97316", "#8b5cf6"]
COLORS_B = ["#8b5cf6", "#ec4899", "#14b8a6", "#f97316", "#e11d48", "#f59e0b"]

SHOT_COUNT = 6


def tiny_jpeg(hex_color: str) -> str:
    from PIL import Image

    img = Image.new("RGB", (30, 30), hex_color)
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


photos_a = [tiny_jpeg(c) for c in COLORS_A]
photos_b = [tiny_jpeg(c) for c in COLORS_B]

# 1. create session as partner A with a 6-photo layout and square photos
req = urllib.request.Request(
    "http://localhost:3000/api/sessions",
    data=json.dumps(
        {
            "name": "Aisha",
            "photos": photos_a,
            "gapSeconds": 5,
            "shotCount": SHOT_COUNT,
            "photoShape": "square",
        }
    ).encode(),
    headers={"Content-Type": "application/json"},
    method="POST",
)
with urllib.request.urlopen(req) as r:
    created = json.load(r)
code = created["code"]
print("created session:", code)

# 2. while awaiting the partner, the creator's photos + layout + shape must be visible
with urllib.request.urlopen(f"http://localhost:3000/api/sessions/{code}") as r:
    awaiting = json.load(r)
assert awaiting["status"] == "awaiting-partner", awaiting["status"]
assert awaiting["shotCount"] == SHOT_COUNT, awaiting.get("shotCount")
assert awaiting["photoShape"] == "square", awaiting.get("photoShape")
assert len(awaiting["photosA"]) == SHOT_COUNT, len(awaiting.get("photosA", []))
print("awaiting: partner can see", len(awaiting["photosA"]), "creator photos, layout", awaiting["shotCount"], "shape", awaiting["photoShape"])

# 3. partner submits the wrong number of photos → rejected
req = urllib.request.Request(
    f"http://localhost:3000/api/sessions/{code}/partner",
    data=json.dumps({"name": "Ben", "photos": photos_b[:4]}).encode(),
    headers={"Content-Type": "application/json"},
    method="POST",
)
try:
    urllib.request.urlopen(req)
    raise SystemExit("FAIL — wrong photo count was accepted")
except urllib.error.HTTPError as e:
    assert e.code == 400, e.code
    print("wrong photo count rejected with", e.code)

# 4. complete as partner B with the full 6-photo set
req = urllib.request.Request(
    f"http://localhost:3000/api/sessions/{code}/partner",
    data=json.dumps({"name": "Ben", "photos": photos_b}).encode(),
    headers={"Content-Type": "application/json"},
    method="POST",
)
with urllib.request.urlopen(req) as r:
    done = json.load(r)
print("partner done:", done)

# 5. fetch session — complete with both photo sets
with urllib.request.urlopen(f"http://localhost:3000/api/sessions/{code}") as r:
    final = json.load(r)
assert final["status"] == "complete", final["status"]
assert final["photoShape"] == "square", final.get("photoShape")
assert len(final["photosA"]) == SHOT_COUNT, len(final["photosA"])
assert len(final["photosB"]) == SHOT_COUNT, len(final["photosB"])
print("final status:", final["status"], "| photos:", len(final["photosA"]), "+", len(final["photosB"]), "| shape:", final["photoShape"])
print("BOOTH_CODE=" + code)
