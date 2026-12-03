import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { stripRetentionMs } from '@/lib/expiry'
import { stripImageUrl, uploadPhoto } from '@/lib/photos'
import { InvalidPhotoError, parseImageDataUrl } from '@/lib/storage'

// Gallery strips: the composited ("generated") image a user deliberately
// saves to the shared gallery. The composite is stored through the same
// storage abstraction as session photos (local disk or S3) with its own
// expiry (STRIP_RETENTION_HOURS, default 7 days; 0 = keep forever), so
// generated images are included in the expiry + cleanup process too.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const SaveStripSchema = z.object({
  roomCode: z.string().trim().min(1).max(8),
  mode: z.enum(['couple', 'solo']),
  nameA: z.string().trim().min(1).max(24),
  nameB: z.string().trim().max(24).nullable().optional(),
  caption: z.string().trim().max(90).nullable().optional(),
  image: z.string().min(1),
})

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const parsed = SaveStripSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'That strip looks invalid — try saving again.' },
        { status: 400 },
      )
    }
    const { roomCode, mode, nameA, nameB, caption, image } = parsed.data

    // Full server-side validation: MIME allowlist, magic bytes, size limit.
    let photoData
    try {
      photoData = parseImageDataUrl(image)
    } catch (error) {
      if (error instanceof InvalidPhotoError) {
        return NextResponse.json({ error: error.message }, { status: 400 })
      }
      throw error
    }

    const retention = stripRetentionMs()
    const expiresAt = retention === null ? null : new Date(Date.now() + retention)

    // Strip row first (the photo row needs its id), then the photo row, then
    // the file — a failed upload compensates by removing the strip row.
    const strip = await db.strip.create({
      data: {
        roomCode: roomCode.toUpperCase(),
        mode,
        nameA,
        nameB: nameB ?? null,
        caption: caption ?? null,
      },
    })

    try {
      await uploadPhoto(photoData, {
        keyPrefix: 'strips',
        kind: 'generated',
        stripId: strip.id,
        expiresAt,
      })
    } catch (error) {
      await db.strip.delete({ where: { id: strip.id } }).catch(() => {})
      throw error
    }

    return NextResponse.json({ id: strip.id }, { status: 201 })
  } catch (error) {
    console.error('Failed to save strip', error)
    return NextResponse.json({ error: 'Could not save your strip right now.' }, { status: 500 })
  }
}

export async function GET() {
  try {
    const strips = await db.strip.findMany({
      orderBy: { createdAt: 'desc' },
      take: 24,
      include: { photo: true },
    })
    return NextResponse.json({
      strips: strips.map((strip) => ({
        id: strip.id,
        roomCode: strip.roomCode,
        mode: strip.mode,
        nameA: strip.nameA,
        nameB: strip.nameB,
        caption: strip.caption,
        // authenticated URL, legacy inline value, or null once expired/deleted
        image: stripImageUrl(strip, strip.photo),
        createdAt: strip.createdAt.toISOString(),
      })),
    })
  } catch (error) {
    console.error('Failed to load strips', error)
    return NextResponse.json({ error: 'Could not load the gallery right now.' }, { status: 500 })
  }
}
