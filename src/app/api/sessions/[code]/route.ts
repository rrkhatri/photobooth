import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { clampPhotoShape } from '@/components/booth/types'
import { buildSessionPhotosView } from '@/lib/photos'

// Status endpoint for a "pass the booth" session. While the partner hasn't
// finished, lightweight info is returned — plus the creator's photos, so the
// partner can see the vibe they should match while taking their own part.
// Once both sides are done the full photo sets come back so either partner
// (or anyone with the link) can composite the finished strip.
//
// Photos are served through /api/photos/<id>; once the session expires and
// the files are cleaned up, the status becomes "expired" (metadata retained).

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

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

    const session = await db.boothSession.findUnique({
      where: { code },
      include: { photos: { orderBy: [{ side: 'asc' }, { position: 'asc' }] } },
    })
    if (!session) {
      return NextResponse.json(
        { error: 'We could not find this booth. Double-check the link your partner sent.' },
        { status: 404 },
      )
    }

    const view = buildSessionPhotosView(session, session.photos)

    if (!session.doneB) {
      return NextResponse.json({
        status: 'awaiting-partner' as const,
        code: session.code,
        nameA: session.nameA,
        gapSeconds: session.gapSeconds,
        shotCount: session.shotCount,
        photoShape: clampPhotoShape(session.photoShape),
        photosA: view.photosA,
        createdAt: session.createdAt.toISOString(),
      })
    }

    // Both sides uploaded but every stored file has since been deleted by the
    // expiry cleanup — keep the metadata, tell the client the photos are gone.
    if (view.filesDeleted) {
      return NextResponse.json({
        status: 'expired' as const,
        code: session.code,
        nameA: session.nameA,
        nameB: session.nameB,
        createdAt: session.createdAt.toISOString(),
        completedAt: session.updatedAt.toISOString(),
      })
    }

    return NextResponse.json({
      status: 'complete' as const,
      code: session.code,
      nameA: session.nameA,
      nameB: session.nameB,
      gapSeconds: session.gapSeconds,
      shotCount: session.shotCount,
      photoShape: clampPhotoShape(session.photoShape),
      photosA: view.photosA,
      photosB: view.photosB,
      createdAt: session.createdAt.toISOString(),
      completedAt: session.updatedAt.toISOString(),
      /** server-computed expiry of the photo files (countdown already running) */
      expiresAt: session.expiresAt ? session.expiresAt.toISOString() : null,
    })
  } catch (error) {
    console.error('Failed to load booth session', error)
    return NextResponse.json(
      { error: 'Could not open this booth right now.' },
      { status: 500 },
    )
  }
}
