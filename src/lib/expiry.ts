/**
 * Expiry configuration — all timestamps are computed SERVER-side.
 *
 *   SESSION_TTL_MINUTES       (default 15)  countdown length after BOTH
 *                                           devices confirmed readiness
 *   SESSION_MAX_LIFETIME_HOURS (default 24) safety net for sessions that
 *                                           never reach both confirmations
 *   STRIP_RETENTION_HOURS     (default 168 = 7 days) gallery strips are
 *                                           generated images and are also
 *                                           expired; 0 keeps them forever
 */

function envNumber(name: string): number | null {
  const raw = process.env[name]
  if (!raw) return null
  const value = Number.parseFloat(raw)
  return Number.isFinite(value) && value >= 0 ? value : null
}

/** How long files live after both devices confirmed readiness (ms). */
export function sessionTtlMs(): number {
  const minutes = envNumber('SESSION_TTL_MINUTES') ?? 15
  return Math.max(1, minutes) * 60_000
}

/** Maximum lifetime of a session before its files are force-expired (ms). */
export function sessionMaxLifetimeMs(): number | null {
  const hours = envNumber('SESSION_MAX_LIFETIME_HOURS') ?? 24
  if (hours === 0) return null // explicit opt-out: rely on the countdown only
  return Math.max(0.016, hours) * 3_600_000 // floor ~1 minute
}

/** Retention for generated gallery strips (ms), or null = keep forever. */
export function stripRetentionMs(): number | null {
  const hours = envNumber('STRIP_RETENTION_HOURS') ?? 168
  if (hours === 0) return null
  return Math.max(0.016, hours) * 3_600_000
}

/** hardExpiresAt value for a session created at `now` (never-null column). */
export function hardExpiryFrom(now: Date): Date {
  const lifetime = sessionMaxLifetimeMs()
  if (lifetime === null) return new Date('2999-01-01T00:00:00.000Z') // disabled
  return new Date(now.getTime() + lifetime)
}

/**
 * Whether a photo's files should already be deleted. Photos follow either
 * their own expiry (strips) or the owning session's expiry/countdown +
 * hard lifetime (session originals).
 */
export interface ExpiryLike {
  expiresAt: Date | null
  session?: { expiresAt: Date | null; hardExpiresAt: Date | null } | null
}

export function isExpired(photo: ExpiryLike, now = new Date()): boolean {
  if (photo.expiresAt && photo.expiresAt.getTime() <= now.getTime()) return true
  const session = photo.session
  if (session) {
    if (session.expiresAt && session.expiresAt.getTime() <= now.getTime()) return true
    if (session.hardExpiresAt && session.hardExpiresAt.getTime() <= now.getTime()) return true
  }
  return false
}
