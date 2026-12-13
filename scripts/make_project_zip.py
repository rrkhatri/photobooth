#!/usr/bin/env python3
"""Create a downloadable zip of the Booth for Two project source.

Includes: all git-tracked files (working-tree versions, so local edits are in).
Excludes: node_modules/, .git/, the old workspace snapshot tar in upload/,
and anything gitignored (.env, skills/, etc.).
"""
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path("/home/z/my-project")
OUT = ROOT / "download" / "booth-for-two-project.zip"
FOLDER = "booth-for-two"  # top-level folder inside the zip
EXCLUDE = {  # tracked, but not meaningful in a source archive
    "upload/workspace-19b638b4-8afa-4860-bcc0-acb931df5547.tar",
    # the zip itself became git-tracked — never archive it inside itself
    "download/booth-for-two-project.zip",
}

def main() -> None:
    raw = subprocess.run(
        ["git", "ls-files", "-z"], cwd=ROOT, check=True, capture_output=True
    ).stdout
    files = [p.decode() for p in raw.split(b"\0") if p]
    files = [p for p in files if p not in EXCLUDE]
    if not files:
        sys.exit("no files found")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    if OUT.exists():
        OUT.unlink()

    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for rel in files:
            src = ROOT / rel
            if not src.is_file():
                print(f"  ! missing on disk, skipped: {rel}")
                continue
            zf.write(src, arcname=f"{FOLDER}/{rel}")

    # Verify integrity and contents
    with zipfile.ZipFile(OUT) as zf:
        bad = zf.testzip()
        if bad is not None:
            sys.exit(f"corrupt entry: {bad}")
        names = zf.namelist()
        assert all(n.startswith(FOLDER + "/") for n in names)

    print(f"entries : {len(names)}")
    print(f"size    : {OUT.stat().st_size / 1024 / 1024:.2f} MB")
    top = sorted({n.split('/')[1] for n in names if '/' in n[11:]})
    print("top-level:", ", ".join(top))

if __name__ == "__main__":
    main()
