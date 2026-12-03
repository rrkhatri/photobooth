/**
 * One-shot cleanup pass for expired photographs — for deployments that
 * prefer an external cron job over the in-process scheduler
 * (set CLEANUP_ENABLED=false on the app instances in that case):
 *
 *   * * * * * cd /app && DATABASE_URL="mysql://…" bun scripts/cleanup-once.ts
 *
 * Uses the same database mutex as the in-process scheduler, so it is safe
 * to run alongside app instances or other workers — at most one cleanup
 * pass processes a batch at a time.
 */
import { runCleanupOnce } from '../src/lib/cleanup'
import { db } from '../src/lib/db'
import { storageBackend } from '../src/lib/storage'

async function main() {
  const backend = storageBackend()
  const result = await runCleanupOnce()
  if (result.skipped) {
    console.log(`[cleanup-once] another worker holds the lock — nothing to do (backend: ${backend})`)
  } else {
    console.log(
      `[cleanup-once] backend=${backend} examined=${result.examined} deleted=${result.deleted} failed=${result.failed}`,
    )
  }
  await db.$disconnect()
  if (result.failed > 0 && result.examined > 0 && result.deleted + result.failed === 0) {
    process.exit(1) // everything failed — surface it to cron
  }
}

main().catch(async (error) => {
  console.error('[cleanup-once] failed:', error)
  await db.$disconnect().catch(() => {})
  process.exit(1)
})
