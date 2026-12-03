import { db } from './db'
import { deletePhoto } from './storage'

/**
 * Background cleanup of expired photographs.
 *
 * How it works:
 *   • Every photo row carries (or inherits from its session) an expiry
 *     timestamp computed server-side at write time — no browser timers.
 *   • A scheduler (started from src/instrumentation.ts when the server
 *     boots, and restartable via scripts/cleanup-once.ts for cron setups)
 *     scans for expired-but-not-deleted photos at least once a minute.
 *   • Each file/object is deleted through the storage abstraction, then the
 *     row is marked `deletedAt` with an atomic conditional UPDATE, so the
 *     whole process is idempotent and safe to retry or run concurrently.
 *   • A single-row mutex table (CleanupLock) keeps multiple app instances
 *     from processing the same batch at the same time. A crashed worker's
 *     lock goes stale after a few minutes and is taken over.
 *   • Database rows are NEVER deleted — only files. Session, strip and
 *     photo metadata is retained permanently.
 *
 * Deletion failures (e.g. object storage hiccup) leave the row untouched and
 * increment `cleanupAttempts`, so the next pass retries automatically.
 */

const LOCK_ROW_ID = 1
/** A lock older than this is considered abandoned (crashed worker). */
const STALE_LOCK_MS = 3 * 60_000

export interface CleanupResult {
  examined: number
  deleted: number
  failed: number
  skipped?: 'locked'
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const value = Number.parseInt(raw, 10)
  return Number.isFinite(value) && value > 0 ? value : fallback
}

function batchSize(): number {
  return envInt('CLEANUP_BATCH_SIZE', 100)
}

/** How often the scheduler scans (seconds; minimum 10). */
export function cleanupIntervalSeconds(): number {
  return Math.max(10, envInt('CLEANUP_INTERVAL_SECONDS', 60))
}

/* ------------------------------------------------------------------ */
/* Cross-instance mutex                                                */
/* ------------------------------------------------------------------ */

async function acquireLock(): Promise<boolean> {
  const staleBefore = new Date(Date.now() - STALE_LOCK_MS)
  // Atomic claim: only succeeds if the lock row is free or stale. Two
  // instances racing here serialize on the row — exactly one wins.
  const claimed = await db.cleanupLock.updateMany({
    where: {
      id: LOCK_ROW_ID,
      OR: [{ lockedAt: null }, { lockedAt: { lt: staleBefore } }],
    },
    data: { lockedAt: new Date() },
  })
  return claimed.count === 1
}

async function releaseLock(): Promise<void> {
  await db.cleanupLock.updateMany({
    where: { id: LOCK_ROW_ID },
    data: { lockedAt: null },
  })
}

/* ------------------------------------------------------------------ */
/* One cleanup pass                                                     */
/* ------------------------------------------------------------------ */

/** Find expired photos: own expiry (strips), session countdown, or the
 *  session's hard maximum lifetime (abandoned sessions). */
function expiredPhotoFilter(now: Date) {
  return {
    deletedAt: null,
    OR: [
      { expiresAt: { lte: now } },
      { session: { expiresAt: { lte: now } } },
      { session: { hardExpiresAt: { lte: now } } },
    ],
  }
}

/** Run one idempotent cleanup pass. Safe to call from any process. */
export async function runCleanupOnce(): Promise<CleanupResult> {
  if (!(await acquireLock())) return { examined: 0, deleted: 0, failed: 0, skipped: 'locked' }

  let deleted = 0
  let failed = 0
  let examined = 0

  try {
    // Keep looping until the expired backlog is drained (bounded per pass).
    for (let round = 0; round < 50; round++) {
      const now = new Date()
      const photos = await db.photo.findMany({
        where: expiredPhotoFilter(now),
        take: batchSize(),
        orderBy: { createdAt: 'asc' },
      })
      if (photos.length === 0) break
      examined += photos.length

      let progressed = 0
      for (const photo of photos) {
        try {
          await deletePhoto({ backend: photo.storage as 'local' | 's3', path: photo.path })
          // Atomic mark: a racing worker that marked it first changes nothing,
          // and re-running after a crash between delete and mark is a no-op.
          const marked = await db.photo.updateMany({
            where: { id: photo.id, deletedAt: null },
            data: { deletedAt: new Date() },
          })
          if (marked.count === 1) deleted++
          progressed++
        } catch (error) {
          failed++
          console.error(
            `[cleanup] failed to delete photo ${photo.id} (${photo.storage}:${photo.path})`,
            error,
          )
          // Leave deletedAt NULL so the next pass retries; count attempts.
          await db.photo
            .updateMany({
              where: { id: photo.id, deletedAt: null },
              data: { cleanupAttempts: { increment: 1 } },
            })
            .catch(() => {})
        }
      }

      // Nothing could be processed (e.g. persistent storage outage) — stop
      // instead of spinning over the same rows.
      if (progressed === 0) break
    }
  } finally {
    await releaseLock().catch((error) => {
      console.error('[cleanup] failed to release the cleanup lock', error)
    })
  }

  return { examined, deleted, failed }
}

/* ------------------------------------------------------------------ */
/* Scheduler (survives restarts — state lives in the database)          */
/* ------------------------------------------------------------------ */

const globalForCleanup = globalThis as unknown as {
  __boothCleanupTimer?: ReturnType<typeof setInterval>
}

async function runScheduledPass(): Promise<void> {
  try {
    const result = await runCleanupOnce()
    if (result.examined > 0 || result.failed > 0) {
      console.log(
        `[cleanup] examined=${result.examined} deleted=${result.deleted} failed=${result.failed}` +
          (result.skipped ? ' (another instance holds the lock)' : ''),
      )
    }
  } catch (error) {
    // Never let a failed pass kill the scheduler (e.g. DB not up yet).
    console.error('[cleanup] pass failed', error)
  }
}

/**
 * Start the in-process cleanup scheduler. Called once on server boot from
 * src/instrumentation.ts; guarded so hot reloads / duplicate calls are
 * harmless. Expiry state itself lives in MySQL, so restarts lose nothing.
 */
export function startCleanupScheduler(): void {
  if (globalForCleanup.__boothCleanupTimer) return

  const timer = setInterval(() => void runScheduledPass(), cleanupIntervalSeconds() * 1000)
  timer.unref?.()
  globalForCleanup.__boothCleanupTimer = timer

  // First pass shortly after boot — catches anything that expired while the
  // server was down.
  const kickoff = setTimeout(() => void runScheduledPass(), 5_000)
  kickoff.unref?.()

  console.log(`[cleanup] scheduler started (every ${cleanupIntervalSeconds()}s)`)
}
