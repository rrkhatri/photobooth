#!/usr/bin/env bash
# Assemble the ZCode Sites deployment stage for Booth for Two.
#
# Cloud runtime: one port (3000), no MySQL, ephemeral $DATA_DIR, no secrets.
# Strategy:
#   - Next.js standalone server (built with the SQLite Prisma client traced in)
#   - booth relay bundled into the Next HTTP server (default /socket.io path)
#   - SQLite database seeded from booth-seed.db under $DATA_DIR
#   - photos under $DATA_DIR/photos (local storage backend)
#   - dead weight pruned: wasm engines for other DB providers, musl sharp,
#     typescript (nothing requires them at runtime — verified by boot test)
#
# Run from the project root after `bun run build`:
#   bash scripts/build-site-stage.sh
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"
STAGE="$ROOT/.zcode-site/stage"
STANDALONE="$ROOT/.next/standalone"

if [ ! -f "$STANDALONE/server.js" ]; then
  echo "ERROR: .next/standalone/server.js missing — run 'bun run build' first." >&2
  exit 1
fi
if [ ! -f "$ROOT/.zcode-site/booth-seed.db" ]; then
  echo "ERROR: .zcode-site/booth-seed.db missing — run 'DATABASE_URL=file:… bunx prisma db push --schema prisma/schema.sqlite.prisma' first." >&2
  exit 1
fi

echo "==> Preparing fresh stage"
rm -rf "$STAGE"
mkdir -p "$STAGE"

echo "==> Copying Next standalone output"
cp -r "$STANDALONE/." "$STAGE/"

# CRITICAL: Turbopack's traced output references packages through hashed
# alias SYMLINKS in .next/node_modules (e.g. @prisma/client-<hash> →
# ../../node_modules/@prisma/client). The deploy packer dedupes directories
# by realpath: since ".next" is walked before "node_modules", the alias is
# followed first and the REAL node_modules/<pkg> is skipped as a duplicate —
# so require('@prisma/client/...') from node_modules/.prisma fails in the
# cloud (works locally, where both paths exist). Materialize every alias
# symlink as a real copy so BOTH paths are packed.
echo "==> Materializing .next/node_modules alias symlinks"
find "$STAGE/.next/node_modules" -type l | while read -r link; do
  target="$(readlink -f "$link")"
  rm "$link"
  cp -a "$target" "$link"
  echo "    $(basename "$link") -> real copy of ${target#$STAGE/}"
done
if [ -n "$(find "$STAGE" -type l -print -quit)" ]; then
  echo "ERROR: unexpected symlinks remain in the stage" >&2
  find "$STAGE" -type l >&2
  exit 1
fi

echo "==> Removing files that must not ship"
rm -f "$STAGE/.env"                       # deploy refuses .env; start.sh sets env
rm -rf "$STAGE/node_modules/@img/sharp-linuxmusl-x64"          # musl → cloud is glibc
rm -rf "$STAGE/node_modules/@img/sharp-libvips-linuxmusl-x64"
rm -rf "$STAGE/node_modules/typescript"                         # unused at runtime
# Base64-wasm engines for DB providers we never use (the nodejs runtime loads
# the native .so engine instead — verified by the local boot + DB smoke test).
# Prune BOTH copies: the real node_modules/@prisma/client and the materialized
# .next/node_modules/@prisma/client-<hash> alias.
find "$STAGE/node_modules/@prisma/client/runtime" \
  "$STAGE/.next/node_modules" \
  \( -name '*.wasm-base64.js' -o -name '*.wasm-base64.mjs' \) -type f -delete
rm -rf "$STAGE/.next/cache" 2>/dev/null || true
# Project files that Next's file tracing pulled into the standalone output
# but the runtime never reads (the compiled app lives in .next/; the served
# static files in public/). upload/ and download/ also hold user data.
rm -rf "$STAGE/upload" "$STAGE/download" "$STAGE/skills" "$STAGE/examples" \
  "$STAGE/mysql-runtime-libs" "$STAGE/mini-services" "$STAGE/tests" \
  "$STAGE/Caddyfile" "$STAGE/DEPLOYMENT.md" "$STAGE/bun.lock"

echo "==> Installing the booth relay + patched bootstrap"
cp "$ROOT/.zcode-site/stage-relay/booth-relay.cjs" "$STAGE/booth-relay.cjs"
cp "$ROOT/.zcode-site/stage-relay/server-wrapper.js" "$STAGE/server.js"
# next-server.js = the pristine generated bootstrap; server.js wraps it to
# capture the http.Server and attach the relay (see server-wrapper.js).
cp "$STANDALONE/server.js" "$STAGE/next-server.js"

echo "==> Replacing package.json with a minimal runtime one"
# The traced standalone node_modules is a pruned set; the project package.json
# (with all devDependencies) would trip the package dependency check.
cat > "$STAGE/package.json" <<'EOF'
{
  "name": "booth-for-two",
  "version": "1.0.0",
  "private": true
}
EOF

echo "==> Copying the SQLite seed database"
cp "$ROOT/.zcode-site/booth-seed.db" "$STAGE/booth-seed.db"

echo "==> Writing start.sh"
cp "$ROOT/.zcode-site/stage-relay/start.sh" "$STAGE/start.sh"
chmod +x "$STAGE/start.sh"

echo "==> Stage summary"
du -sh "$STAGE"
echo "files: $(find "$STAGE" -type f | wc -l)"
