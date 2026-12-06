import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { isExpired } from '@/lib/expiry'
import { getPhoto, PhotoNotFoundError } from '@/lib/storage'

/**
 * Authenticated photo serving route — the single way stored photographs are
 * delivered to browsers, for BOTH storage backends:
 *
 *   • local mode: streams the file from PHOTO_STORAGE_DIR (a directory
 *     outside public/, so nothing is statically served)
 *   • S3 mode: fetches the object with the server's credentials and streams
 *     it through — object keys are never exposed and the bucket can stay
 *     fully private
 *
 * Security properties:
 *   • the storage path comes from the database row, never from the request
 *     (no directory traversal / arbitrary object reads)
 *   • soft-deleted photos answer 410 Gone
 *   • expired photos (own expiry, session countdown, or hard lifetime)
 *     answer 410 Gone even before the cleanup pass removed the files
 *   • responses are private (browser-only, 5 minutes) — temporary personal
 *     photographs are never cached publicly or immutably
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// Prisma cuid ids — reject obviously malformed ids before touching the DB.
const PHOTO_ID_PATTERN = /^[a-zA-Z0-9]{20,40}$/

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    if (!PHOTO_ID_PATTERN.test(id)) {
      return NextResponse.json({ error: 'Not found.' }, { status: 404 })
    }

    const photo = await db.photo.findUnique({
      where: { id },
      include: { session: { select: { expiresAt: true, hardExpiresAt: true } } },
    })
    if (!photo || photo.deletedAt) {
      return NextResponse.json(
        { error: 'This photo is no longer available.' },
        { status: 410, headers: { 'Cache-Control': 'no-store' } },
      )
    }

    // Expired but not yet swept by the cleanup pass — refuse immediately.
    if (isExpired({ ...photo, session: photo.session })) {
      return NextResponse.json(
        { error: 'This photo has expired.' },
        { status: 410, headers: { 'Cache-Control': 'no-store' } },
      )
    }

    let body: ReadableStream<Uint8Array>
    try {
      body = await getPhoto({ backend: photo.storage as 'local' | 's3', path: photo.path })
    } catch (error) {
      if (error instanceof PhotoNotFoundError) {
        // Live row but missing file: a storage integrity problem (photo
        // storage not persistent across restarts, or objects removed).
        // Log loudly so operators see the real cause — strips cannot
        // develop on devices that haven't cached the photo yet.
        console.error(
          `[storage] photo file missing for live row ${photo.id} ` +
            `(${photo.storage}:${photo.path}) — is PHOTO_STORAGE_DIR on a persistent volume / ` +
            'the bucket intact? See DEPLOYMENT.md',
        )
        return NextResponse.json(
          { error: 'This photo is no longer available.' },
          { status: 404, headers: { 'Cache-Control': 'no-store' } },
        )
      }
      throw error
    }

    const download = request.nextUrl.searchParams.get('download') === '1'
    const extension = photo.mimeType.split('/')[1] ?? 'jpg'
    const headers = new Headers({
      'Content-Type': photo.mimeType,
      'Cache-Control': 'private, max-age=300',
    })
    if (photo.byteSize > 0) headers.set('Content-Length', String(photo.byteSize))
    if (download) {
      headers.set('Content-Disposition', `attachment; filename="booth-${photo.id.slice(0, 8)}.${extension}"`)
    }

    return new Response(body, { status: 200, headers })
  } catch (error) {
    console.error('Failed to serve photo', error)
    return NextResponse.json({ error: 'Could not load this photo right now.' }, { status: 500 })
  }
}
