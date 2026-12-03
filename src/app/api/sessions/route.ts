import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'

// "Pass the booth" sessions: the creator finishes their 4 poses, a share code
// is returned, and the partner completes their part later via /booth/[code].

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no 0/O/1/I
const PHOTO_SCHEMA = z
  .array(z.string().startsWith('data:image/').max(1_600_000))
  .length(4)

const CreateSessionSchema = z.object({
  name: z.string().trim().min(1).max(24),
  photos: PHOTO_SCHEMA,
  gapSeconds: z.number().int().min(1).max(30).default(5),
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
    const { name, photos, gapSeconds } = parsed.data

    // Retry on the (very unlikely) code collision
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const session = await db.boothSession.create({
          data: {
            code: generateCode(),
            gapSeconds,
            nameA: name,
            photosA: JSON.stringify(photos),
          },
        })
        return NextResponse.json({ code: session.code }, { status: 201 })
      } catch (error) {
        const message = error instanceof Error ? error.message : ''
        if (!message.includes('Unique constraint')) throw error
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
