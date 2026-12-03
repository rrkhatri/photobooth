import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { persistImage } from '@/lib/storage'

const SaveStripSchema = z.object({
  roomCode: z.string().trim().min(1).max(8),
  mode: z.enum(['couple', 'solo']),
  nameA: z.string().trim().min(1).max(24),
  nameB: z.string().trim().max(24).nullable().optional(),
  caption: z.string().trim().max(90).nullable().optional(),
  image: z.string().startsWith('data:image/').max(6_500_000),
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
    // S3 mode (AWS envs present) uploads the JPEG and stores its URL;
    // server mode returns the data URL unchanged (existing workflow).
    const storedImage = await persistImage(image, 'strips')
    const strip = await db.strip.create({
      data: {
        roomCode: roomCode.toUpperCase(),
        mode,
        nameA,
        nameB: nameB ?? null,
        caption: caption ?? null,
        image: storedImage,
      },
    })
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
    })
    return NextResponse.json({ strips })
  } catch (error) {
    console.error('Failed to load strips', error)
    return NextResponse.json({ error: 'Could not load the gallery right now.' }, { status: 500 })
  }
}
