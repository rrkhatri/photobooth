# Deploying Booth for Two

The app is a Next.js (App Router) server plus a small socket.io relay, a
MySQL database (Prisma), and — optionally — an S3 bucket for photo storage.

```
browser ── Next.js server (port 3000)  ── MySQL  (sessions, gallery strips)
        └─ booth-service (port 3003,   ── S3     (photos, when AWS envs are set)
           socket.io relay for the
           live "booth for two" mode)
```

## 1. Environment variables

See `.env.example`. The short version:

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | `mysql://user:pass@host:3306/database` — the app uses MySQL (Prisma `provider = "mysql"`) |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET`, `AWS_REGION` | no | When all set, photos are uploaded to S3 and only URLs land in MySQL. When absent, photos are stored inline as data URLs (the original workflow) |
| `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE`, `S3_PUBLIC_BASE_URL` | no | For S3-compatible stores (Cloudflare R2, MinIO, Spaces, B2) and CDNs in front of the bucket |
| `NEXT_PUBLIC_BOOTH_SERVICE_URL` | no | Public base URL of the socket.io relay, if it is not reachable same-origin (build-time variable) |

## 2. Database (MySQL)

Any reachable MySQL 8+ / MariaDB 10.6+ works: Railway MySQL, PlanetScale,
AWS RDS, DigitalOcean Managed MySQL, or your own server. Create an empty
database (e.g. `booth_for_two`) with `utf8mb4`, then apply the schema:

```bash
bun install

# simple deploys — creates/updates tables directly from the schema
DATABASE_URL="mysql://…" bun run db:push

# or, production-style — applies prisma/migrations (baseline included)
DATABASE_URL="mysql://…" bunx prisma migrate deploy
```

Note: photos can be several MB each. If you do **not** configure S3, make
sure the server's `max_allowed_packet` is at least 64 MB
(`SET GLOBAL max_allowed_packet = 67108864;` on MySQL/MariaDB).

Migrating from the old SQLite database (if you still have `db/custom.db`):

```bash
DATABASE_URL="mysql://…" bun run scripts/migrate-sqlite-to-mysql.ts db/custom.db
```

## 3. Photo storage on S3 (optional)

### 3.1 Bucket + IAM

1. Create a bucket, e.g. `my-booth-photos`, and block **public** access —
   serve objects through CloudFront (recommended) or make the bucket public
   if you prefer simplicity.
2. Create an IAM user (or role) with least-privilege write access. Policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "s3:PutObject",
      "Resource": "arn:aws:s3:::my-booth-photos/*"
    }
  ]
}
```

3. Set `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET`,
   `AWS_REGION` in the deployment environment.

Objects are written under `strips/<uuid>.jpg` (gallery strips) and
`sessions/<code>/a-0.jpg…` / `b-0.jpg…` (pass-the-booth photos) with
`Cache-Control: public, max-age=31536000, immutable`.

### 3.2 Bucket CORS (required)

The strip compositor draws photos onto an HTML canvas and exports the
result. Photos loaded from another origin must be served with CORS headers,
otherwise exports fail with "Could not load a photo for the strip".
Bucket → Permissions → CORS configuration:

```json
[
  {
    "AllowedHeaders": ["*"],
    "AllowedMethods": ["GET"],
    "AllowedOrigins": ["https://your-app-domain.com"],
    "ExposeHeaders": [],
    "MaxAgeSeconds": 3000
  }
]
```

### 3.3 Serving the photos

- Simple: disable "Block public access" and let the app use the default
  `https://<bucket>.s3.<region>.amazonaws.com/<key>` URLs.
- Recommended: CloudFront in front of the bucket, then set
  `S3_PUBLIC_BASE_URL=https://cdn.your-domain.com` (forward the
  `Origin` header in the cache behavior so CORS keeps working).

S3-compatible alternatives work too — Cloudflare R2 example:

```env
AWS_ACCESS_KEY_ID=<r2 access key>
AWS_SECRET_ACCESS_KEY=<r2 secret>
S3_BUCKET=my-booth-photos
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
S3_FORCE_PATH_STYLE=true
S3_PUBLIC_BASE_URL=https://cdn.my-domain.com
```

## 4. Build and run the Next.js server

```bash
bun install
bun run build          # produces .next/standalone (output: "standalone")
cp -r .next/static .next/standalone/.next/
cp -r public .next/standalone/

cd .next/standalone
NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 \
DATABASE_URL="mysql://…" \
[AWS_…] node server.js   # or: bun server.js
```

## 5. The realtime relay (booth-service)

The live couple mode needs `mini-services/booth-service` (socket.io, port
3003). Run it next to the app:

```bash
cd mini-services/booth-service
bun install
bun index.ts            # or: node --experimental-strip-types index.ts
```

- Same host + reverse proxy: route websocket traffic (path `/`, upgrade
  requests) from your domain to port 3003 — no env var needed, the client
  connects same-origin.
- Different domain: set `NEXT_PUBLIC_BOOTH_SERVICE_URL=https://booth-ws.example.com`
  **before building** (it is inlined into the client bundle). The relay
  already accepts cross-origin connections.

Solo mode and pass-the-booth (share-code) mode work without the relay.

## 6. Quick deploy sketches

**Railway** — add a MySQL plugin, set `DATABASE_URL` (and the AWS vars if
you want S3), build `bun install && bun run build`, start
`bunx prisma migrate deploy && node .next/standalone/server.js`. Run
`mini-services/booth-service` as a second service and set
`NEXT_PUBLIC_BOOTH_SERVICE_URL` to its public URL.

**VPS (single box)** — MySQL + the app + the relay behind nginx/Caddy:

```
example.com/*         -> localhost:3000   (Next.js)
ws.example.com/ or
example.com/booth-ws/ -> localhost:3003   (socket.io relay)
```

**This workspace's preview** — `.zscripts/dev.sh` starts a bundled
user-space MariaDB (`scripts/mysql-dev.sh`), pushes the schema and boots
`next dev`. The packaged platform build (`bun run build` via
`.zscripts/build.sh`) requires `DATABASE_URL` to be set at boot since the
database is no longer a bundled SQLite file.
