import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'

// Status endpoint for a "pass the booth" session. While the partner hasn't
// finished, lightweight info is returned — plus the creator's photos, so the
// partner can see the vibe they should match while taking their own part.
// Once both sides are done the full photo sets come back so either partner
// (or anyone with the link) can composite the finished strip.

function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  try {
    const { code: rawCode } = await params
    const code = normalizeCode(rawCode)
    if (!code) {
      return NextResponse.json({ error: 'Booth code is missing.' }, { status: 400 })
    }

    const session = await db.boothSession.findUnique({ where: { code } })
    if (!session) {
      return NextResponse.json(
        { error: 'We could not find this booth. Double-check the link your partner sent.' },
        { status: 404 },
      )
    }

    if (!session.doneB) {
      return NextResponse.json({
        status: 'awaiting-partner' as const,
        code: session.code,
        nameA: session.nameA,
        gapSeconds: session.gapSeconds,
        shotCount: session.shotCount,
        photosA: JSON.parse(session.photosA) as string[],
        createdAt: session.createdAt.toISOString(),
      })
    }

    return NextResponse.json({
      status: 'complete' as const,
      code: session.code,
      nameA: session.nameA,
      nameB: session.nameB,
      gapSeconds: session.gapSeconds,
      shotCount: session.shotCount,
      photosA: JSON.parse(session.photosA) as string[],
      photosB: JSON.parse(session.photosB ?? '[]') as string[],
      createdAt: session.createdAt.toISOString(),
      completedAt: session.updatedAt.toISOString(),
    })
  } catch (error) {
    console.error('Failed to load booth session', error)
    return NextResponse.json(
      { error: 'Could not open this booth right now.' },
      { status: 500 },
    )
  }
}
