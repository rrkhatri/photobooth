import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { discardSessionPhotos, uploadPhoto, validatePhotoBatch } from '@/lib/photos'
import { InvalidPhotoError } from '@/lib/storage'

// The partner completes their part of a "pass the booth" session here.
// Once this lands, both sides are done and the strip can be composited.
//
// Photos go to file storage (local disk or S3); each Photo row is created
// before its file, so a failed upload leaves no orphaned objects and a
// crash mid-way is healed by the expiry cleanup.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAX_BATCH_PHOTOS = 16

const PartnerSchema = z.object({
  name: z.string().trim().min(1).max(24),
  photos: z.array(z.string().min(1)).min(1).max(MAX_BATCH_PHOTOS),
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

    const body = await request.json()
    const parsed = PartnerSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Your booth part looks incomplete — please retake the session.' },
        { status: 400 },
      )
    }

    const session = await db.boothSession.findUnique({ where: { code } })
    if (!session) {
      return NextResponse.json(
        { error: 'We could not find this booth. Double-check the link your partner sent.' },
        { status: 404 },
      )
    }
    if (session.doneB) {
      return NextResponse.json(
        { error: 'This booth is already complete — open the link to see the strip.' },
        { status: 409 },
      )
    }

    // the partner's photos must fill the layout the creator picked
    if (parsed.data.photos.length !== session.shotCount) {
      return NextResponse.json(
        {
          error: `This strip takes ${session.shotCount} ${
            session.shotCount === 1 ? 'photo' : 'photos'
          } — please retake the session with the same layout.`,
        },
        { status: 400 },
      )
    }

    let validated
    try {
      validated = validatePhotoBatch(parsed.data.photos)
    } catch (error) {
      if (error instanceof InvalidPhotoError) {
        return NextResponse.json({ error: error.message }, { status: 400 })
      }
      throw error
    }

    // A previous failed attempt may have left live rows for this side —
    // remove their files first so positional duplicates cannot pile up.
    await discardSessionPhotos(session.id, 'b')

    for (let i = 0; i < validated.length; i++) {
      await uploadPhoto(validated[i]!, {
        keyPrefix: 'sessions',
        kind: 'original',
        sessionId: session.id,
        side: 'b',
        position: i,
      })
    }

    // Mark the session complete only after every photo landed. If this
    // update fails after uploads, the photos stay linked to the session and
    // the client can retry — the earlier rows are replaced by this attempt's
    // positional rows on a clean retry (see below).
    await db.boothSession.update({
      where: { code },
      data: {
        nameB: parsed.data.name,
        doneB: true,
      },
    })

    return NextResponse.json({ ok: true }, { status: 201 })
  } catch (error) {
    console.error('Failed to complete booth session', error)
    return NextResponse.json(
      { error: 'Could not save your booth right now — please try again.' },
      { status: 500 },
    )
  }
}
