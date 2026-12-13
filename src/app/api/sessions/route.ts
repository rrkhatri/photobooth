import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { isLayoutOption, isPhotoShapeId, type PhotoShapeId } from '@/components/booth/types'
import { hardExpiryFrom } from '@/lib/expiry'
import { uploadPhoto, validatePhotoBatch } from '@/lib/photos'
import { InvalidPhotoError } from '@/lib/storage'

// "Pass the booth" sessions: the creator finishes their poses, a share code
// is returned, and the partner completes their part later via /booth/[code].
//
// Photos are stored as files (local disk or S3 — see src/lib/storage.ts);
// MySQL keeps only metadata rows. Sessions get a hard maximum lifetime so
// abandoned booths never keep photos around indefinitely.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no 0/O/1/I
const MAX_BATCH_PHOTOS = 16

const CreateSessionSchema = z.object({
  name: z.string().trim().min(1).max(24),
  photos: z.array(z.string().min(1)).min(1).max(MAX_BATCH_PHOTOS),
  gapSeconds: z.number().int().min(1).max(30).default(5),
  /** how many photos the strip holds: 2, 4, 6 or 8 */
  shotCount: z
    .number()
    .int()
    .refine(isLayoutOption, 'Photos per strip must be 2, 4, 6 or 8.')
    .default(4),
  /** the shape of every photo in this strip — the partner captures in it too */
  photoShape: z
    .string()
    .refine(isPhotoShapeId, 'Photo shape must be portrait, landscape or square.')
    .default('landscape'),
})

function generateCode(): string {
  let code = ''
  for (let i = 0; i < 4; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]
  }
  return code
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const parsed = CreateSessionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Your booth part looks incomplete — please retake the session.' },
        { status: 400 },
      )
    }
    const { name, photos, gapSeconds, shotCount, photoShape } = parsed.data
    if (photos.length !== shotCount) {
      return NextResponse.json(
        { error: 'The photo count does not match the chosen strip layout.' },
        { status: 400 },
      )
    }
    const shape: PhotoShapeId = isPhotoShapeId(photoShape) ? photoShape : 'landscape'

    // Full server-side validation: MIME allowlist, magic bytes, per-photo
    // and per-batch size limits (throws InvalidPhotoError).
    let validated
    try {
      validated = validatePhotoBatch(photos)
    } catch (error) {
      if (error instanceof InvalidPhotoError) {
        return NextResponse.json({ error: error.message }, { status: 400 })
      }
      throw error
    }

    // Retry on the (very unlikely) code collision. The session row is
    // created before any file is written, and each photo row is created
    // before its file — so a failure never leaves orphaned objects.
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = generateCode()
      try {
        const session = await db.boothSession.create({
          data: {
            code,
            gapSeconds,
            shotCount,
            photoShape: shape,
            nameA: name,
            hardExpiresAt: hardExpiryFrom(new Date()),
          },
        })

        for (let i = 0; i < validated.length; i++) {
          await uploadPhoto(validated[i]!, {
            keyPrefix: 'sessions',
            kind: 'original',
            sessionId: session.id,
            side: 'a',
            position: i,
          })
        }

        return NextResponse.json({ code: session.code }, { status: 201 })
      } catch (error) {
        const message = error instanceof Error ? error.message : ''
        if (error instanceof InvalidPhotoError) {
          return NextResponse.json({ error: error.message }, { status: 400 })
        }
        if (!message.includes('Unique constraint')) throw error
        // code collision — try the next code
      }
    }
    return NextResponse.json(
      { error: 'Could not open a booth code — please try again.' },
      { status: 500 },
    )
  } catch (error) {
    console.error('Failed to create booth session', error)
    return NextResponse.json(
      { error: 'Could not save your booth right now — please try again.' },
      { status: 500 },
    )
  }
}
