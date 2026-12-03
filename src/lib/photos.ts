import type { BoothSession, Photo, Strip } from '@prisma/client'
import { db } from '@/lib/db'
import {
  InvalidPhotoError,
  MAX_PHOTOS_PER_BATCH,
  assertBatchSize,
  deletePhoto,
  getPhotoUrl,
  parseImageDataUrl,
  planPhotoPath,
  storageBackend,
  writePhotoFile,
} from '@/lib/storage'

/**
 * Photo service — the glue between the storage abstraction (src/lib/storage.ts)
 * and the database. Everything a route needs to accept, store and list photos.
 */

export interface ParsedPhoto {
  mimeType: string
  bytes: Buffer
}

/**
 * Validate a whole upload batch server-side: count limit, per-photo MIME +
 * magic bytes + size, and the total batch size. Throws InvalidPhotoError
 * (HTTP 400) with a human-friendly message on the first problem.
 */
export function validatePhotoBatch(dataUrls: string[]): ParsedPhoto[] {
  if (!Array.isArray(dataUrls)) throw new InvalidPhotoError('No photos were uploaded.')
  if (dataUrls.length === 0) throw new InvalidPhotoError('No photos were uploaded.')
  if (dataUrls.length > MAX_PHOTOS_PER_BATCH) {
    throw new InvalidPhotoError(`At most ${MAX_PHOTOS_PER_BATCH} photos can be uploaded at once.`)
  }
  const parsed = dataUrls.map((dataUrl, index) => {
    try {
      return parseImageDataUrl(dataUrl)
    } catch (error) {
      if (error instanceof InvalidPhotoError) {
        throw new InvalidPhotoError(`Photo ${index + 1}: ${error.message}`)
      }
      throw error
    }
  })
  assertBatchSize(parsed.reduce((total, photo) => total + photo.bytes.length, 0))
  return parsed
}

export interface UploadPhotoOptions {
  /** logical folder, e.g. "sessions" or "strips" (server controlled) */
  keyPrefix: string
  kind: 'original' | 'generated'
  sessionId?: string
  stripId?: string
  side?: 'a' | 'b'
  position?: number
  /** own expiry (used for generated strips); session photos follow the session */
  expiresAt?: Date | null
}

/**
 * Store one already-validated photo: create the metadata row first, then
 * write the file. This order makes orphaned files impossible — if the write
 * fails the row is marked deleted, and if the process dies in between, the
 * cleanup pass treats the missing file as already deleted (idempotent).
 */
export async function uploadPhoto(
  parsed: ParsedPhoto,
  opts: UploadPhotoOptions,
): Promise<Photo> {
  const relativePath = planPhotoPath(opts.keyPrefix, parsed.mimeType)
  const photo = await db.photo.create({
    data: {
      sessionId: opts.sessionId,
      stripId: opts.stripId,
      kind: opts.kind,
      side: opts.side,
      position: opts.position ?? 0,
      storage: storageBackend(),
      path: relativePath,
      mimeType: parsed.mimeType,
      byteSize: parsed.bytes.length,
      expiresAt: opts.expiresAt ?? null,
    },
  })
  try {
    await writePhotoFile(relativePath, parsed.bytes, parsed.mimeType)
  } catch (error) {
    // Remove any partial file, then mark the row deleted so the failed
    // attempt leaves nothing live behind.
    await deletePhoto({ backend: photo.storage as 'local' | 's3', path: relativePath }).catch(
      () => {},
    )
    await db.photo
      .updateMany({ where: { id: photo.id, deletedAt: null }, data: { deletedAt: new Date() } })
      .catch(() => {})
    throw error
  }
  return photo
}

/**
 * Remove any live (not yet deleted) photos of one side of a session — files
 * first (best effort), then the rows are marked deleted. Used when a partner
 * retries a failed submission so positional duplicates cannot pile up.
 */
export async function discardSessionPhotos(sessionId: string, side: 'a' | 'b'): Promise<void> {
  const stale = await db.photo.findMany({
    where: { sessionId, side, deletedAt: null },
  })
  for (const photo of stale) {
    try {
      await deletePhoto({ backend: photo.storage as 'local' | 's3', path: photo.path })
    } catch (error) {
      console.error(`[photos] failed to remove stale photo ${photo.id}`, error)
    }
    await db.photo
      .updateMany({ where: { id: photo.id, deletedAt: null }, data: { deletedAt: new Date() } })
      .catch(() => {})
  }
}

/* ------------------------------------------------------------------ */
/* Read helpers — build the API responses                              */
/* ------------------------------------------------------------------ */

export interface SessionPhotosView {
  /** photo URLs (or legacy inline values) per side, positional */
  photosA: (string | null)[]
  photosB: (string | null)[]
  /** true when the session's files were stored and have since been deleted */
  filesDeleted: boolean
}

/**
 * Build the photo lists for a session response. New sessions serve photos
 * through /api/photos/<id>; legacy sessions (pre-migration rows with inline
 * values) keep working until scripts/migrate-inline-photos.ts is run.
 */
export function buildSessionPhotosView(
  session: BoothSession,
  photos: Photo[],
): SessionPhotosView {
  // The lists are positional (index = slot in the strip). Size them by the
  // session's layout (or the highest stored position, whichever is larger)
  // — NOT by the total photo count, which covers BOTH sides.
  const shotCount = photos.reduce(
    (max, photo) => Math.max(max, photo.position + 1),
    session.shotCount,
  )
  const photosA: (string | null)[] = new Array(shotCount).fill(null)
  const photosB: (string | null)[] = new Array(shotCount).fill(null)

  for (const photo of photos) {
    if (photo.deletedAt) continue
    if (photo.position < 0 || photo.position >= shotCount) continue
    if (photo.side === 'a') photosA[photo.position] = getPhotoUrl(photo.id)
    else if (photo.side === 'b') photosB[photo.position] = getPhotoUrl(photo.id)
  }

  // Legacy fallback: no rows for a side -> use the deprecated inline column.
  if (!photos.some((p) => p.side === 'a') && session.photosA) {
    try {
      const legacy = JSON.parse(session.photosA) as unknown
      if (Array.isArray(legacy)) {
        legacy.forEach((value, index) => {
          if (typeof value === 'string' && index < shotCount) photosA[index] = value
        })
      }
    } catch {
      /* corrupt legacy payload — leave empty */
    }
  }
  if (!photos.some((p) => p.side === 'b') && session.photosB) {
    try {
      const legacy = JSON.parse(session.photosB) as unknown
      if (Array.isArray(legacy)) {
        legacy.forEach((value, index) => {
          if (typeof value === 'string' && index < shotCount) photosB[index] = value
        })
      }
    } catch {
      /* corrupt legacy payload — leave empty */
    }
  }

  const filesDeleted = photos.length > 0 && photos.every((p) => p.deletedAt !== null)
  return { photosA, photosB, filesDeleted }
}

/**
 * Image value for a gallery strip: the authenticated photo URL when the
 * composite is file-managed, the legacy inline value for old rows, or null
 * once the file has expired and been deleted.
 */
export function stripImageUrl(strip: Strip, photo: Photo | null): string | null {
  if (photo) return photo.deletedAt ? null : getPhotoUrl(photo.id)
  return strip.image ?? null
}
