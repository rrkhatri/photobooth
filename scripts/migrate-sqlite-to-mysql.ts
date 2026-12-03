/**
 * One-time migration: copy all rows from the old SQLite database
 * (db/custom.db.sqlite-backup) into the MySQL database from DATABASE_URL.
 *
 * Run with bun (uses bun:sqlite for the source, Prisma for the target):
 *   DATABASE_URL="mysql://booth:booth-dev-password@127.0.0.1:3306/booth_for_two" \
 *     bun run scripts/migrate-sqlite-to-mysql.ts
 */
import { Database } from 'bun:sqlite'
import { PrismaClient } from '@prisma/client'

const SQLITE_PATH = process.argv[2] ?? 'db/custom.db.sqlite-backup'

type StripRow = {
  id: string
  roomCode: string
  mode: string
  nameA: string
  nameB: string | null
  caption: string | null
  image: string
  createdAt: string // SQLite stores ISO strings? (stored as DATETIME — comes back as number/string)
}

type SessionRow = {
  id: string
  code: string
  gapSeconds: number
  shotCount: number
  nameA: string
  photosA: string
  nameB: string | null
  photosB: string | null
  doneB: number
  createdAt: string | number
  updatedAt: string | number
}

function toDate(value: unknown): Date {
  if (value instanceof Date) return value
  if (typeof value === 'number') return new Date(value < 1e12 ? value * 1000 : value)
  if (typeof value === 'string') {
    // SQLite CURRENT_TIMEstyle: "2025-12-03 06:49:31.123" (space separator) or ISO
    const normalized = value.includes('T') ? value : value.replace(' ', 'T') + 'Z'
    const d = new Date(normalized)
    if (!Number.isNaN(d.getTime())) return d
    return new Date(value)
  }
  return new Date()
}

const sqlite = new Database(SQLITE_PATH, { readonly: true })
const prisma = new PrismaClient()

async function main() {
  const strips = sqlite
    .query('SELECT * FROM Strip ORDER BY createdAt ASC')
    .all() as unknown as StripRow[]
  const sessions = sqlite
    .query('SELECT * FROM BoothSession ORDER BY createdAt ASC')
    .all() as unknown as SessionRow[]

  console.log(`Source SQLite: ${strips.length} strips, ${sessions.length} booth sessions`)

  // Truncate target tables so re-runs are idempotent (dev data only).
  await prisma.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 0')
  await prisma.strip.deleteMany()
  await prisma.boothSession.deleteMany()
  await prisma.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 1')

  for (const s of strips) {
    await prisma.strip.create({
      data: {
        id: s.id,
        roomCode: s.roomCode,
        mode: s.mode,
        nameA: s.nameA,
        nameB: s.nameB ?? null,
        caption: s.caption ?? null,
        image: s.image,
        createdAt: toDate(s.createdAt),
      },
    })
  }
  console.log(`Migrated ${strips.length} strips`)

  for (const s of sessions) {
    const createdAt = toDate(s.createdAt)
    await prisma.boothSession.create({
      data: {
        id: s.id,
        code: s.code,
        gapSeconds: s.gapSeconds,
        shotCount: s.shotCount,
        nameA: s.nameA,
        photosA: s.photosA,
        nameB: s.nameB ?? null,
        photosB: s.photosB ?? null,
        doneB: Boolean(s.doneB),
        // hard expiry is NOT NULL now — arm it from the original creation time
        hardExpiresAt: new Date(createdAt.getTime() + 24 * 3_600_000),
        createdAt,
        updatedAt: toDate(s.updatedAt),
      },
    })
  }
  console.log(`Migrated ${sessions.length} booth sessions`)
  console.log(
    'Note: sessions keep their legacy inline photos in the deprecated columns —\n' +
      'run scripts/migrate-inline-photos.ts afterwards to move them to file storage.',
  )

  const check = {
    strips: await prisma.strip.count(),
    sessions: await prisma.boothSession.count(),
  }
  console.log('MySQL row counts after migration:', check)
  if (check.strips !== strips.length || check.sessions !== sessions.length) {
    throw new Error('Row count mismatch — check the logs above.')
  }
  console.log('Migration OK')
}

main()
  .catch((error) => {
    console.error('Migration failed:', error)
    process.exitCode = 1
  })
  .finally(() => {
    sqlite.close()
    void prisma.$disconnect()
  })
