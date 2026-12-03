import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { persistImages } from '@/lib/storage'

// The partner completes their part of a "pass the booth" session here.
// Once this lands, both sides are done and the strip can be composited.

const PartnerSchema = z.object({
  name: z.string().trim().min(1).max(24),
  photos: z
    .array(z.string().startsWith('data:image/').max(1_600_000))
    .min(2)
    .max(8),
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

    // S3 mode uploads the photos under sessions/<code>/b-<i> and stores
    // URLs; server mode keeps data URLs inline (existing workflow).
    const storedPhotos = await persistImages(parsed.data.photos, `sessions/${code}`, 'b')

    await db.boothSession.update({
      where: { code },
      data: {
        nameB: parsed.data.name,
        photosB: JSON.stringify(storedPhotos),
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
