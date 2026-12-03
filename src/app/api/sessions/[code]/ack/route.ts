import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { sessionTtlMs } from '@/lib/expiry'

/**
 * Device readiness confirmation for a "pass the booth" session.
 *
 * Business rules (all enforced server-side):
 *   • Each device (a = creator, b = partner) confirms once it has received
 *     and rendered the finished strip.
 *   • Duplicate confirmations are ignored — they never reset the timer.
 *   • The 15-minute countdown (SESSION_TTL_MINUTES) starts only when BOTH
 *     devices have confirmed AND both photo sets were uploaded (doneB).
 *   • A single device confirming alone never triggers expiry — if the other
 *     device never confirms, the session's hardExpiresAt is the fallback.
 *   • expiresAt is set exactly once, atomically (`WHERE expiresAt IS NULL`),
 *     so concurrent confirmations cannot start two different countdowns.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const AckSchema = z.object({
  side: z.enum(['a', 'b']),
})

function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  try {
    const { code: rawCode } = await params
    const code = normalizeCode(rawCode)
    if (!code) {
      return NextResponse.json({ error: 'Booth code is missing.' }, { status: 400 })
    }

    const body = await request.json().catch(() => null)
    const parsed = AckSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid confirmation.' }, { status: 400 })
    }

    const session = await db.boothSession.findUnique({ where: { code } })
    if (!session) {
      return NextResponse.json({ error: 'We could not find this booth.' }, { status: 404 })
    }

    // 1. Record this device's confirmation — only if not already confirmed,
    //    so repeats and reconnects are idempotent no-ops.
    await db.boothSession.updateMany({
      where: {
        id: session.id,
        ...(parsed.data.side === 'a' ? { readyA: null } : { readyB: null }),
      },
      data: parsed.data.side === 'a' ? { readyA: new Date() } : { readyB: new Date() },
    })

    // 2. Re-read: if both devices have confirmed and the strip is complete,
    //    start the countdown exactly once (atomic conditional update).
    const fresh = await db.boothSession.findUnique({ where: { id: session.id } })
    if (!fresh) {
      return NextResponse.json({ error: 'We could not find this booth.' }, { status: 404 })
    }

    if (fresh.doneB && fresh.readyA && fresh.readyB) {
      const expiresAt = new Date(Date.now() + sessionTtlMs())
      // The WHERE expiresAt: null guard makes this set-once: a concurrent or
      // duplicate confirmation cannot move the deadline.
      await db.boothSession.updateMany({
        where: { id: fresh.id, expiresAt: null },
        data: { expiresAt },
      })
    }

    const final = await db.boothSession.findUnique({ where: { id: session.id } })
    return NextResponse.json({
      ok: true,
      readyA: !!final?.readyA,
      readyB: !!final?.readyB,
      expiresAt: final?.expiresAt ? final.expiresAt.toISOString() : null,
    })
  } catch (error) {
    console.error('Failed to confirm booth readiness', error)
    return NextResponse.json({ error: 'Could not confirm right now.' }, { status: 500 })
  }
}
