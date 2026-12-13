/**
 * Next.js instrumentation hook — runs once when the server process boots
 * (both `next dev` and the production standalone server).
 *
 * Starts the background cleanup scheduler for expired photographs. All
 * expiry state lives in MySQL, so the scheduler simply needs to be running
 * again after a restart — nothing is lost.
 *
 * Disable with CLEANUP_ENABLED=false (e.g. when you prefer running
 * scripts/cleanup-once.ts from an external cron job instead).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.CLEANUP_ENABLED !== 'false') {
    // A failure here (e.g. the native query engine cannot load on this
    // platform) must NEVER poison the server: an unhandled rejection from
    // this hook makes every request answer 500. Log it and keep serving —
    // only the automatic photo expiry is lost until it is fixed.
    try {
      const { startCleanupScheduler } = await import('./lib/cleanup')
      startCleanupScheduler()
    } catch (error) {
      console.error('[cleanup] scheduler failed to start — photos will not auto-expire:', error)
    }
  }
}
