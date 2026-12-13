# Deploying Booth for Two

The app is a Next.js (App Router) server plus a small socket.io relay, a
MySQL database (Prisma), and a photo storage layer that is either the
**local filesystem** (default) or an **S3-compatible object store** (optional).

```
browser ── Next.js server (port 3000) ── MySQL              (sessions, photo metadata — never image bytes)
        │     └─ /api/photos/[id]  ── storage/photos/       (local files, default)
        │                          └─ S3 / R2 / MinIO …     (private bucket, optional)
        └─ booth-service (port 3003, socket.io relay for the
           live "booth for two" mode)
```

Key behaviours:

* **Photos are never stored in MySQL.** The database keeps only metadata
  (storage backend, relative path / object key, MIME type, size, expiry).
* **Local mode (default):** files are written under `PHOTO_STORAGE_DIR`
  (default `./storage/photos`, outside `public/`) and served through the
  authenticated route `/api/photos/<id>`.
* **S3 mode:** files are uploaded to a **private** bucket; only object keys
  are stored in MySQL. The app fetches objects with the server's credentials
  and streams them through the same `/api/photos/<id>` route. No public
  bucket URLs, no presigned URLs, no bucket CORS needed.
* **Automatic expiration:** session photos are deleted 15 minutes after
  **both devices confirmed** they received the finished strip; abandoned
  sessions are cleaned after a configurable maximum lifetime; gallery strips
  are retained for a configurable period. Metadata rows are kept forever.
* **Background cleanup:** a scheduler inside the Next.js server sweeps
  expired photos at least once a minute (a standalone cron script is
  available as an alternative). A database mutex makes it safe with
  multiple app instances.

---

## 1. Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | — | **Required.** `mysql://user:pass@host:3306/database`. MySQL 8+ or MariaDB 10.6+. |
| `PHOTO_STORAGE_DIR` | `./storage/photos` | Local-mode photo directory. **Must live on a persistent volume.** Kept outside `public/`; files are served only through `/api/photos/<id>`. |
| `MAX_PHOTO_MB` | `5` | Max decoded size per uploaded photograph. |
| `MAX_BATCH_MB` | `40` | Max total decoded size per upload batch (max 16 photos per batch). |
| `SESSION_TTL_MINUTES` | `15` | Countdown length after both devices confirmed readiness. |
| `SESSION_MAX_LIFETIME_HOURS` | `24` | Fallback lifetime for sessions that never reach both confirmations (abandoned booths). `0` disables the fallback. |
| `STRIP_RETENTION_HOURS` | `168` (7 days) | How long saved gallery strips (generated images) are kept. `0` keeps them forever. |
| `CLEANUP_ENABLED` | `true` | Start the in-process cleanup scheduler on boot. Set `false` if you run the cleanup from cron instead. |
| `CLEANUP_INTERVAL_SECONDS` | `60` | How often the scheduler sweeps for expired photos (min 10). |
| `CLEANUP_BATCH_SIZE` | `100` | Photos processed per sweep chunk. |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | — | S3 credentials (also accepts `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`). |
| `S3_BUCKET` | — | Bucket name (also accepts `AWS_S3_BUCKET`). |
| `AWS_REGION` | — | AWS region. For S3-compatible endpoints it can be omitted (`auto` is used). |
| `S3_ENDPOINT` | — | Custom endpoint for S3-compatible stores (R2, MinIO, Spaces, B2…). |
| `S3_FORCE_PATH_STYLE` | `false` | `true` for most S3-compatible stores (R2, MinIO). |
| `NEXT_PUBLIC_BOOTH_SERVICE_URL` | — | Public base URL of the socket.io relay when it is not reachable same-origin (build-time variable). |
| `BOOTH_SERVICE_ORIGINS` | `*` | Comma-separated origins allowed to connect to the relay. Restrict this in production. |

**S3 mode activates only when** `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`
and `S3_BUCKET` are all set (plus region, unless an endpoint is given).
Anything missing → local filesystem mode.

> `S3_PUBLIC_BASE_URL` from the old deployment is **no longer used**: photos
> are never exposed through public bucket URLs. You can remove it from your
> environment.

---

## 2. Database (MySQL)

Any reachable MySQL 8+ / MariaDB 10.6+ works: Railway MySQL, PlanetScale,
AWS RDS, DigitalOcean Managed MySQL, or your own server. Create an empty
database (e.g. `booth_for_two`) with `utf8mb4`, then apply the schema:

```bash
bun install
DATABASE_URL="mysql://…" bunx prisma migrate deploy   # applies prisma/migrations
# or, for simple deploys:  DATABASE_URL="mysql://…" bun run db:push
```

Migrations are additive (the `Photo` + `CleanupLock` tables and the
readiness/expiry columns are added; nothing is dropped). Existing rows keep
their legacy inline photo columns until you run the data migration below.

### Migrating legacy data

* From the old **SQLite** database:
  ```bash
  DATABASE_URL="mysql://…" bun run scripts/migrate-sqlite-to-mysql.ts db/custom.db
  ```
* Old deployments stored photos as **base64 data URLs inside MySQL**
  (`BoothSession.photosA/photosB`, `Strip.image`). Move them onto file
  storage and free the database:
  ```bash
  DATABASE_URL="mysql://…" bun scripts/migrate-inline-photos.ts          # real run
  DATABASE_URL="mysql://…" bun scripts/migrate-inline-photos.ts --dry-run
  ```
  The script is idempotent — interrupted runs can simply be restarted.
  Migrated session photos get the session's normal expiry (the hard
  lifetime is re-armed from "now"; pass `--no-rewind` to keep old deadlines).

Because photos are files now, `max_allowed_packet` no longer needs to be
huge — the default is fine.

---

## 3. Photo storage

### 3.1 Local filesystem (default)

* Files are written under `PHOTO_STORAGE_DIR` (default `./storage/photos`,
  relative to the working directory of the server process) with
  server-generated UUID names — `sessions/<uuid>.jpg` and `strips/<uuid>.jpg`.
* The directory sits **outside** `public/`, so nothing is statically served.
  Photos are streamed by the authenticated route `/api/photos/<id>`, which
  resolves the path from the database (never from the request), blocks
  directory traversal, and refuses expired/deleted photos with `410 Gone`.
* Responses carry `Cache-Control: private, max-age=300` — short, browser-only
  caching that respects the temporary nature of the photos.

**Persistence warning — read this before choosing local storage:**

* Local filesystem storage **requires a persistent disk/volume**. On platforms
  with an ephemeral filesystem (Heroku dynos, most container rebuilds,
  Railway/Render without a volume), **photos will disappear on redeploy or
  restart**. Use a mounted volume, or use S3-compatible storage instead.
* **Multiple app instances + local storage do not mix**: photos uploaded on
  instance A live on A's disk. Serving and cleanup would break. Either run a
  single instance, put the storage dir on shared network storage, or use
  S3-compatible storage (which works with any number of instances).

### 3.2 AWS S3

1. Create a **private** bucket (keep "Block public access" ON — the app
   never serves bucket URLs to browsers).
2. Create an IAM user (or role) with least-privilege access — the app needs
   exactly these object-level actions:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
         "Resource": "arn:aws:s3:::my-booth-photos/*"
       }
     ]
   }
   ```

   (Add `s3:ListBucket` on `arn:aws:s3:::my-booth-photos` only if you want
   bucket-level enumeration for operational tooling — the app does not
   need it.)
3. Set the env vars:

   ```env
   AWS_ACCESS_KEY_ID=…
   AWS_SECRET_ACCESS_KEY=…
   S3_BUCKET=my-booth-photos
   AWS_REGION=ap-south-1
   ```

**Bucket CORS configuration is NOT required.** The browser never talks to
the bucket directly — the app server fetches objects with its credentials
and streams them same-origin through `/api/photos/<id>`. This is also why
the canvas compositor (strip export) works without any CORS setup: the
photos are same-origin images, which cannot taint the canvas.

### 3.3 Cloudflare R2 (and other S3-compatible stores)

```env
AWS_ACCESS_KEY_ID=<r2 access key>
AWS_SECRET_ACCESS_KEY=<r2 secret>
S3_BUCKET=my-booth-photos
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
S3_FORCE_PATH_STYLE=true
```

* Works the same as AWS S3: private bucket, app-served photos, deletes
  included. The R2 token needs the *Object Read & Write* permission
  (Get/Put/Delete).
* MinIO / DigitalOcean Spaces / Backblaze B2 follow the same pattern:
  set `S3_ENDPOINT` and `S3_FORCE_PATH_STYLE=true`.
* Optional belt-and-braces: a bucket lifecycle rule that deletes objects
  under `sessions/` and `strips/` after a few days catches anything a
  crashed cleanup could theoretically miss (the app's own cleanup is the
  primary mechanism).

---

## 4. Automatic photo expiration

Business rules (all timestamps are computed **server-side**):

1. Device A uploads its photos (session created, hard lifetime armed).
2. Device B uploads its photos (session complete, strip can be composited).
3. Each device confirms readiness once it has **rendered the finished strip**
   (`POST /api/sessions/<code>/ack`) — the app's result view does this
   automatically.
4. Only when **both** devices have confirmed does the
   `SESSION_TTL_MINUTES` (default 15 min) countdown start. `expires_at` is
   set exactly once with an atomic conditional update:
   * a single device confirming never triggers expiry;
   * duplicate confirmations / reconnects never reset the timer;
   * if one device disappears, the other's confirmation just waits — the
     session's hard lifetime is the fallback.
5. When the countdown elapses (or the hard lifetime passes for sessions
   that never got both confirmations), the cleanup deletes **all original
   and generated photo files** of that session.
6. Database rows are **never deleted** — photos are marked `deleted_at`,
   and the booth/session/strip metadata (names, layout, timestamps) is
   retained permanently. Expired sessions answer `status: "expired"`,
   expired photos answer `410 Gone`.

Gallery strips (generated images saved on purpose) get their own expiry at
save time: `STRIP_RETENTION_HOURS` (default 7 days, `0` = keep forever).
The gallery then shows the strip's metadata with a placeholder.

Solo sessions and live couple sessions never upload photos to the server
(solo stays on the device; live sessions are relayed peer-to-peer), so they
have nothing to expire.

---

## 5. Background cleanup

* **How it runs:** `src/instrumentation.ts` starts a scheduler when the
  Next.js server boots (dev and production/standalone). Every
  `CLEANUP_INTERVAL_SECONDS` (default 60) it scans MySQL for expired,
  not-yet-deleted photos and removes their files through the storage
  abstraction (local FS **and** S3/R2 alike).
* **Survives restarts:** all expiry state lives in the database
  (`expires_at`, `hard_expires_at`, `deleted_at`); the scheduler just
  rescans. A photo that expired while the server was down is swept on the
  first pass after boot.
* **Retries:** a failed deletion (e.g. storage hiccup) leaves the row
  untouched and increments `cleanup_attempts`; the next pass retries.
  Deletion is idempotent (a missing file counts as deleted), so running the
  sweep twice, or after a crash, is always safe.
* **Multiple instances:** a single-row mutex table (`CleanupLock`) ensures
  only one instance processes a batch at a time; a crashed worker's lock
  goes stale after 3 minutes. Per-photo marking uses atomic conditional
  updates, so even a race cannot double-delete or lose a deletion.
* **External cron instead:** set `CLEANUP_ENABLED=false` on the app and run

  ```bash
  * * * * * cd /app && DATABASE_URL="mysql://…" bun scripts/cleanup-once.ts
  ```

  The script uses the same mutex, so mixing it with app instances is safe.

---

## 6. Build and run the Next.js server

```bash
bun install
bun run build          # produces .next/standalone (output: "standalone")
cp -r .next/static .next/standalone/.next/   # (bun run build does this already)
cp -r public .next/standalone/

cd .next/standalone
NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 \
DATABASE_URL="mysql://…" \
[PHOTO_STORAGE_DIR=/var/lib/booth/photos] \
[AWS_… / S3_…] node server.js   # or: bun server.js
```

The cleanup scheduler starts automatically on boot (see §5).

---

## 7. The realtime relay (booth-service)

The live couple mode needs `mini-services/booth-service` (socket.io, port
3003). Rooms live in memory (photos are relayed peer-to-peer and never
persisted there), so run it as a **single instance**.

```bash
cd mini-services/booth-service
bun install
bun index.ts            # or: node --experimental-strip-types index.ts
```

### Security model

* `room:create` returns a room code **plus a join token**. The creator
  shares an **invite link** (`https://your-app/?booth=CODE&t=TOKEN`); the
  waiting screen shows code + link with a copy button.
* `room:join` requires code **and** token (compared in constant time), so
  guessing or overhearing the 4-char code alone cannot get anyone in.
* All socket events validate room membership; names, photos and preview
  frames are validated server-side before relaying.
* Failed joins are rate-limited per IP (8 failures / 60s), as are room
  creations (12 / 60s).
* Disconnects clear the room/session state, so reconnects cannot create
  duplicate device confirmations.
* Set `BOOTH_SERVICE_ORIGINS=https://your-app-domain.com` to restrict which
  origins may connect (unset allows all — fine when reached same-origin
  behind a reverse proxy).

### Reverse proxy

The relay listens on path `/` (do not change it — the bundled Caddyfile
routes on it). Proxy that path with WebSocket upgrades:

**How the browser finds the relay (use-booth-socket.ts):** before creating
the socket it probes same-origin `/socket.io` with a plain engine.io
handshake. If an embedded relay answers there (single-port deploys where the
relay is attached to the app's own HTTP server — see
`mini-services/booth-service/relay-attach.ts`), it connects to it — no
configuration, no second port, no query params. Otherwise it falls back to
the workspace preview route (`/?XTransformPort=3003`, routed by the preview
host's Caddy to the standalone relay on port 3003). Setting
`NEXT_PUBLIC_BOOTH_SERVICE_URL` at build time overrides both probes and
connects straight to that URL.

**Caddy**

```
booth.example.com {
    handle /booth-ws/* {
        uri strip_prefix /booth-ws
        reverse_proxy localhost:3003
    }
    reverse_proxy localhost:3000
}
```

**nginx** (the `upgrade` header pair is what makes WebSocket work):

```nginx
location /booth-ws/ {
    proxy_pass http://127.0.0.1:3003/;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 60s;
}
```

Same host + reverse proxy → the client connects same-origin, no env var
needed. Different domain → set
`NEXT_PUBLIC_BOOTH_SERVICE_URL=https://booth-ws.example.com` **before
building** (it is inlined into the client bundle).

Solo mode and pass-the-booth (share-code) mode work without the relay.

---

## 8. Deployment sketches

**VPS (single box — simplest)** — MySQL + the app + the relay behind
nginx/Caddy. Local filesystem storage is fine **if** you keep
`PHOTO_STORAGE_DIR` on the root disk (not a tmpfs!) and run one app
instance. Apply migrations in the deploy step:

```bash
bun install && bun run build
DATABASE_URL="mysql://…" bunx prisma migrate deploy
cd .next/standalone && DATABASE_URL="mysql://…" node server.js &
cd ../mini-services/booth-service && bun index.ts &
```

**Railway** — add a MySQL plugin and set `DATABASE_URL`. **Do not use local
filesystem storage** unless you attach a Volume and point
`PHOTO_STORAGE_DIR` at it — Railway's filesystem is ephemeral, so photos
stored on it are lost on every redeploy. S3/R2 storage (or any
S3-compatible plugin) is the recommended setup. Build
`bun install && bun run build`, start with
`bunx prisma migrate deploy && node .next/standalone/server.js`. Run
`mini-services/booth-service` as a **second service** and set
`NEXT_PUBLIC_BOOTH_SERVICE_URL` to its public URL at build time.

**Render** — same pattern. A Render Disk can back
`PHOTO_STORAGE_DIR=/var/data/booth-photos` for single-instance local
storage; otherwise use S3/R2. Render Cron Jobs can run
`scripts/cleanup-once.ts` if you prefer external scheduling
(set `CLEANUP_ENABLED=false` on the web service).

**Fly.io / containers** — mount a volume for local storage
(`[mounts] source="booth_photos" destination="/var/lib/booth/photos"` plus
`PHOTO_STORAGE_DIR=/var/lib/booth/photos`) or use S3/R2. Run the relay as a
separate process/service.

**This workspace's preview** — `.zscripts/dev.sh` starts the bundled
user-space MariaDB (`scripts/mysql-dev.sh`), applies the schema and boots
`next dev` + the relay. The packaged platform build requires `DATABASE_URL`
to be set at boot. The preview host's filesystem is **ephemeral** — treat
its local photo storage as demo-only.

---

## 9. Operations quick reference

```bash
# apply schema/migrations
DATABASE_URL="mysql://…" bunx prisma migrate deploy

# run one cleanup pass manually
DATABASE_URL="mysql://…" bun scripts/cleanup-once.ts

# verify what would be migrated from legacy inline storage
DATABASE_URL="mysql://…" bun scripts/migrate-inline-photos.ts --dry-run

# tests (local dev environment)
bash scripts/test-storage-expiry.sh          # local storage + expiry + cleanup E2E
bash scripts/test-s3-e2e.sh                  # S3-compatible storage E2E (s3rver)
bun scripts/test-gap-broadcast.ts            # relay: session pacing (run first)
bun scripts/test-booth-service.ts            # relay: full flow incl. tokens (run last)
python3 scripts/test-pass-flow.py            # pass-the-booth REST flow
```

## 10. Known limitations

* Local filesystem storage needs a persistent volume and a single app
  instance (or shared network storage). Ephemeral-filesystem platforms lose
  photos on redeploys.
* The relay keeps rooms in memory — it must be a single instance (sticky
  sessions if you must scale it; rooms are short-lived, so a restart only
  affects live sessions in progress).
* Pass-the-booth share codes are 4 characters; anyone with the link/code can
  view that session's photos until they expire. Codes are unguessable photo
  *IDs* in URLs (cuid), but the session endpoint itself is code-gated by
  design.
* The in-process cleanup scheduler does not run on serverless platforms
  that never keep a process alive (e.g. Vercel functions). There, use
  S3 storage + an external cron running `scripts/cleanup-once.ts`, or a
  bucket lifecycle rule.

---

## 11. Troubleshooting

### The finished strip shows "Something went wrong — try again"

The finished strip is composited in the browser from photos served through
`/api/photos/<id>`. When that error appears, the browser console shows a
`PhotoLoadError` with the actual reason:

- **"This booth's photos have expired and were removed."** — normal behavior:
  photos are deleted `SESSION_TTL_MINUTES` (default 15) after both devices
  have viewed the finished strip.
- **"Some photos are missing from the server storage."** — the database rows
  exist but the photo files are gone. The server log then shows
  `[storage] photo file missing for live row …`. Typical causes:
  - `PHOTO_STORAGE_DIR` is not on a **persistent volume** — files written to
    the container filesystem are lost on every restart or redeploy (Railway
    and Render containers are ephemeral by default).
  - The app runs **multiple instances** with local storage — every instance
    only sees its own files. Mount shared storage or switch to S3 mode.
  - The storage directory lives somewhere a rebuild wipes (e.g. inside
    `.next/`).
  Fix: point `PHOTO_STORAGE_DIR` at an absolute path on a persistent volume,
  or configure the S3 backend (see the photo storage section above).
- **"Could not load a photo for the strip."** — a network hiccup; the
  "Try again" button on the error re-attempts the render.
