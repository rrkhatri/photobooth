"""E2E test of the pass-the-booth flow: create session as A, complete as B."""
import base64
import io
import json
import urllib.request

# tiny 40x30 JPEGs as data URLs (solid colors) — the API just stores strings
COLORS_A = ["#e11d48", "#f59e0b", "#10b981", "#3b82f6"]
COLORS_B = ["#8b5cf6", "#ec4899", "#14b8a6", "#f97316"]


def tiny_jpeg(hex_color: str) -> str:
    from PIL import Image

    img = Image.new("RGB", (40, 30), hex_color)
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


photos_a = [tiny_jpeg(c) for c in COLORS_A]
photos_b = [tiny_jpeg(c) for c in COLORS_B]

# 1. create session as partner A
req = urllib.request.Request(
    "http://localhost:3000/api/sessions",
    data=json.dumps({"name": "Aisha", "photos": photos_a, "gapSeconds": 5}).encode(),
    headers={"Content-Type": "application/json"},
    method="POST",
)
with urllib.request.urlopen(req) as r:
    created = json.load(r)
code = created["code"]
print("created session:", code, "status:", created.get("status"))

# 2. complete as partner B
req = urllib.request.Request(
    f"http://localhost:3000/api/sessions/{code}/partner",
    data=json.dumps({"name": "Ben", "photos": photos_b}).encode(),
    headers={"Content-Type": "application/json"},
    method="POST",
)
with urllib.request.urlopen(req) as r:
    done = json.load(r)
print("partner done, status:", done.get("status"), "nameB:", done.get("nameB"))

# 3. fetch session — should be complete with both photo sets
with urllib.request.urlopen(f"http://localhost:3000/api/sessions/{code}") as r:
    final = json.load(r)
print("final status:", final["status"])
print("photosA count:", len(final["photosA"]), "photosB count:", len(final["photosB"]))
print("BOOTH_CODE=" + code)
