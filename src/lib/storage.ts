import { createReadStream } from 'fs'
import { mkdir, rm, stat, unlink, writeFile } from 'fs/promises'
import { Readable } from 'stream'
import path from 'path'
import { randomUUID } from 'crypto'
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'

/**
 * Photo storage for the booth — one abstraction, two backends.
 *
 * Which backend is active is decided by the environment:
 *
 * 1. S3 mode — when the S3/AWS env vars are present
 *    (AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / S3_BUCKET [/ AWS_REGION]).
 *    Photos are uploaded to a PRIVATE bucket; MySQL stores only the object
 *    key + metadata. Objects are never exposed via public URLs — the app
 *    serves them through the authenticated route /api/photos/[id], which
 *    streams the bytes from the bucket and enforces expiry.
 *
 * 2. Local mode (default) — no S3 env vars. Photos are written to the local
 *    filesystem under PHOTO_STORAGE_DIR (outside the public/ directory);
 *    MySQL stores only the relative path + metadata. Files are served
 *    through the same authenticated route, which resolves the path from the
 *    database (never from client input) and enforces expiry.
 *
 * Both modes produce identical responses, so no consumer needs to know which
 * backend is active (the row-writing wrapper lives in src/lib/photos.ts):
 *
 *   uploadPhoto(...)   in src/lib/photos.ts — validate, insert row, write file
 *   getPhoto(stored)                   -> web stream for serving the bytes
 *   deletePhoto(stored)                -> idempotent file/object removal
 *   getPhotoUrl(id)                    -> "/api/photos/<id>" (authenticated)
 *
 * S3-compatible stores (AWS S3, Cloudflare R2, MinIO, DigitalOcean Spaces,
 * Backblaze B2, …) work via S3_ENDPOINT / S3_FORCE_PATH_STYLE.
 */

export type StorageBackend = 'local' | 's3'

export interface StoredPhoto {
  backend: StorageBackend
  /** local: path relative to PHOTO_STORAGE_DIR · s3: object key */
  path: string
  mimeType: string
  byteSize: number
}

/* ------------------------------------------------------------------ */
/* Limits — configurable via env, read at call time (never at build)   */
/* ------------------------------------------------------------------ */

/** Maximum number of original photographs accepted in a single upload. */
export const MAX_PHOTOS_PER_BATCH = 16

function envInt(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const value = Number.parseInt(raw, 10)
  return Number.isFinite(value) && value > 0 ? value : fallback
}

/** Maximum decoded size of a single photograph, in bytes. */
export function maxPhotoBytes(): number {
  return envInt('MAX_PHOTO_MB', 5) * 1024 * 1024
}

/** Maximum total decoded size of one upload batch, in bytes. */
export function maxBatchBytes(): number {
  return envInt('MAX_BATCH_MB', 40) * 1024 * 1024
}

/* ------------------------------------------------------------------ */
/* Backend selection                                                   */
/* ------------------------------------------------------------------ */

interface S3Config {
  bucket: string
  region: string
  accessKeyId: string
  secretAccessKey: string
  endpoint?: string
  forcePathStyle: boolean
}

function loadS3Config(): S3Config | null {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID ?? process.env.S3_ACCESS_KEY_ID
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY ?? process.env.S3_SECRET_ACCESS_KEY
  const bucket = process.env.S3_BUCKET ?? process.env.AWS_S3_BUCKET
  const endpoint = process.env.S3_ENDPOINT
  const region =
    process.env.AWS_REGION ??
    process.env.AWS_DEFAULT_REGION ??
    process.env.S3_REGION ??
    // S3-compatible endpoints don't care about the region
    (endpoint ? 'auto' : undefined)

  // All required S3 envs present -> S3 mode. Anything missing -> local mode.
  if (!accessKeyId || !secretAccessKey || !bucket || !region) return null

  return {
    bucket,
    region,
    accessKeyId,
    secretAccessKey,
    endpoint: endpoint || undefined,
    forcePathStyle:
      process.env.S3_FORCE_PATH_STYLE === 'true' || process.env.S3_FORCE_PATH_STYLE === '1',
  }
}

/** Which storage backend is active for this process. */
export function storageBackend(): StorageBackend {
  return loadS3Config() === null ? 'local' : 's3'
}

let s3Client: S3Client | null = null

function getS3Client(config: S3Config): S3Client {
  if (!s3Client) {
    s3Client = new S3Client({
      region: config.region,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      ...(config.endpoint ? { endpoint: config.endpoint } : {}),
      ...(config.forcePathStyle ? { forcePathStyle: true } : {}),
    })
  }
  return s3Client
}

/* ------------------------------------------------------------------ */
/* Data URL parsing + validation                                       */
/* ------------------------------------------------------------------ */

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

/** Magic-byte signatures for the accepted image types. */
function matchesMagicBytes(mimeType: string, bytes: Buffer): boolean {
  if (mimeType === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  }
  if (mimeType === 'image/png') {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
    )
  }
  if (mimeType === 'image/webp') {
    // RIFF....WEBP
    return (
      bytes.length >= 12 &&
      bytes.toString('ascii', 0, 4) === 'RIFF' &&
      bytes.toString('ascii', 8, 12) === 'WEBP'
    )
  }
  return false
}

/**
 * Parse and fully validate a base64 image data URL: MIME allowlist, size
 * limit and actual magic bytes (contents), not just the declared type.
 */
export function parseImageDataUrl(dataUrl: string): { mimeType: string; bytes: Buffer } {
  if (typeof dataUrl !== 'string' || dataUrl.length === 0) {
    throw new InvalidPhotoError('Empty photo.')
  }
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl)
  if (!match) {
    throw new InvalidPhotoError('Only base64 JPEG, PNG or WebP photos are accepted.')
  }
  const mimeType = match[1]!
  let bytes: Buffer
  try {
    bytes = Buffer.from(match[2]!.replace(/\s+/g, ''), 'base64')
  } catch {
    throw new InvalidPhotoError('The photo data is malformed.')
  }
  if (bytes.length === 0) throw new InvalidPhotoError('The photo is empty.')
  if (bytes.length > maxPhotoBytes()) {
    throw new InvalidPhotoError('That photo is too large.')
  }
  if (!matchesMagicBytes(mimeType, bytes)) {
    throw new InvalidPhotoError('That file does not look like a real image.')
  }
  return { mimeType, bytes }
}

/** Thrown for client-caused upload problems (maps to HTTP 400). */
export class InvalidPhotoError extends Error {}

/* ------------------------------------------------------------------ */
/* Local filesystem backend                                            */
/* ------------------------------------------------------------------ */

/** Root directory for locally stored photos (outside the public/ dir). */
export function localStorageDir(): string {
  const configured = process.env.PHOTO_STORAGE_DIR
  if (configured && configured.trim()) return path.resolve(configured.trim())
  return path.join(process.cwd(), 'storage', 'photos')
}

/**
 * Resolve a stored relative path to an absolute one, refusing anything that
 * would escape the storage root (defense in depth — paths only ever come
 * from our own database, never from clients).
 */
function resolveLocalPath(relative: string): string {
  const root = localStorageDir()
  const absolute = path.resolve(root, relative)
  if (absolute !== root && !absolute.startsWith(root + path.sep)) {
    throw new Error('Refusing to access a path outside the photo storage root.')
  }
  return absolute
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

/**
 * Plan the server-controlled storage name for a photo: a random UUID with
 * an extension derived from the validated MIME type, under a logical folder
 * (`sessions`, `strips`, …). Client input never influences paths or keys.
 */
export function planPhotoPath(keyPrefix: string, mimeType: string): string {
  const extension = MIME_EXTENSIONS[mimeType] ?? 'bin'
  const folder = keyPrefix.replace(/^\/+|\/+$/g, '')
  return `${folder}/${randomUUID()}.${extension}`
}

/**
 * Write validated photo bytes to the active backend under the planned path.
 * Returns which backend was used (recorded on the Photo row).
 */
export async function writePhotoFile(
  relativePath: string,
  bytes: Buffer,
  mimeType: string,
): Promise<StorageBackend> {
  const config = loadS3Config()
  if (config) {
    try {
      await getS3Client(config).send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: relativePath,
          Body: bytes,
          ContentType: mimeType,
          // Private, short-lived browser caching only — these are temporary
          // personal photographs, never one-year public immutable assets.
          CacheControl: 'private, max-age=300',
        }),
      )
    } catch (error) {
      // Fail loudly rather than silently falling back to inline DB rows.
      console.error(`Failed to upload photo to object storage (key ${relativePath})`, error)
      throw new Error('Photo storage is unavailable right now.')
    }
    return 's3'
  }

  const absolute = resolveLocalPath(relativePath)
  await mkdir(path.dirname(absolute), { recursive: true })
  await writeFile(absolute, bytes)
  return 'local'
}

/** Authenticated URL through which a stored photo can be fetched. */
export function getPhotoUrl(photoId: string): string {
  return `/api/photos/${photoId}`
}

/**
 * Open a stored photo for serving. Local files stream from disk; S3 objects
 * are fetched from the bucket with the server's credentials. MIME type and
 * size come from the database row the caller already holds.
 */
export async function getPhoto(
  stored: Pick<StoredPhoto, 'backend' | 'path'>,
): Promise<ReadableStream<Uint8Array>> {
  if (stored.backend === 's3') {
    const config = loadS3Config()
    if (!config) throw new Error('S3 storage is not configured.')
    const response = await getS3Client(config).send(
      new GetObjectCommand({ Bucket: config.bucket, Key: stored.path }),
    )
    if (!response.Body) throw new PhotoNotFoundError()
    // The AWS SDK v3 request stream -> web stream, consumed by Response().
    return (response.Body as unknown as { transformToWebStream: () => ReadableStream<Uint8Array> }).transformToWebStream()
  }

  const absolute = resolveLocalPath(stored.path)
  const info = await stat(absolute).catch(() => null)
  if (!info || !info.isFile()) throw new PhotoNotFoundError()
  return Readable.toWeb(createReadStream(absolute)) as unknown as ReadableStream<Uint8Array>
}

/** Thrown when a stored photo's file is missing locally. */
export class PhotoNotFoundError extends Error {}

/**
 * Delete a stored photo. Safe to call repeatedly: a missing file/object is
 * treated as success, so crashed runs can simply be retried.
 */
export async function deletePhoto(stored: Pick<StoredPhoto, 'backend' | 'path'>): Promise<void> {
  if (stored.backend === 's3') {
    const config = loadS3Config()
    if (!config) throw new Error('S3 storage is not configured.')
    // DeleteObject on a missing key succeeds (idempotent) on AWS S3 and R2.
    await getS3Client(config).send(
      new DeleteObjectCommand({ Bucket: config.bucket, Key: stored.path }),
    )
    return
  }

  const absolute = resolveLocalPath(stored.path)
  try {
    await unlink(absolute)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') throw error
    // Already gone — that is success for an idempotent delete.
  }
  // Best-effort: prune the now-empty logical folder (e.g. storage/photos/sessions).
  try {
    await rm(path.dirname(absolute), { recursive: false }).catch(() => {})
  } catch {
    /* never fatal */
  }
}

/** Batch size guard helper: total decoded bytes across a photo list. */
export function assertBatchSize(bytes: number): void {
  if (bytes > maxBatchBytes()) {
    throw new InvalidPhotoError('That batch of photos is too large — retake with fewer photos.')
  }
}
