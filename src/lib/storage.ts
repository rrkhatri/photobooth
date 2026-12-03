import { randomUUID } from 'crypto'
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'

/**
 * Photo storage for the booth.
 *
 * Two modes, picked automatically at runtime:
 *
 * 1. S3 mode — when the AWS-related env vars are present
 *    (AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / S3_BUCKET [/ AWS_REGION]).
 *    Images are uploaded to the bucket and only their https URLs are stored
 *    in MySQL, keeping rows small and making the app safe to run on hosts
 *    with ephemeral disks.
 *
 * 2. Server mode (default, existing workflow) — no AWS env vars present.
 *    Images stay as base64 data URLs inside MySQL (LongText columns).
 *
 * Both modes produce values that work interchangeably in <img src> and the
 * canvas compositor, so no consumer of these values needs to care which
 * storage backend is active.
 *
 * S3-compatible stores (Cloudflare R2, MinIO, DigitalOcean Spaces, Backblaze
 * B2, …) work too: set S3_ENDPOINT, S3_FORCE_PATH_STYLE and optionally
 * S3_PUBLIC_BASE_URL (e.g. a CloudFront distribution in front of the bucket).
 */

interface S3Config {
  bucket: string
  region: string
  accessKeyId: string
  secretAccessKey: string
  endpoint?: string
  publicBaseUrl?: string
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

  // All required AWS envs present -> S3 mode. Anything missing -> server mode.
  if (!accessKeyId || !secretAccessKey || !bucket || !region) return null

  return {
    bucket,
    region,
    accessKeyId,
    secretAccessKey,
    endpoint: endpoint || undefined,
    publicBaseUrl: process.env.S3_PUBLIC_BASE_URL || undefined,
    forcePathStyle:
      process.env.S3_FORCE_PATH_STYLE === 'true' || process.env.S3_FORCE_PATH_STYLE === '1',
  }
}

const s3Config = loadS3Config()

/** True when the AWS env vars are present and photos go to S3. */
export function isS3StorageEnabled(): boolean {
  return s3Config !== null
}

let s3Client: S3Client | null = null

function getS3Client(): S3Client {
  if (!s3Client) {
    if (!s3Config) throw new Error('S3 storage is not configured')
    s3Client = new S3Client({
      region: s3Config.region,
      credentials: {
        accessKeyId: s3Config.accessKeyId,
        secretAccessKey: s3Config.secretAccessKey,
      },
      ...(s3Config.endpoint ? { endpoint: s3Config.endpoint } : {}),
      ...(s3Config.forcePathStyle ? { forcePathStyle: true } : {}),
    })
  }
  return s3Client
}

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '')
}

/** Public https URL for an object stored in the bucket. */
export function s3PublicUrl(key: string): string {
  if (!s3Config) throw new Error('S3 storage is not configured')
  const { bucket, region, endpoint, publicBaseUrl, forcePathStyle } = s3Config

  if (publicBaseUrl) return `${trimTrailingSlash(publicBaseUrl)}/${key}`
  if (endpoint) {
    const base = trimTrailingSlash(endpoint)
    if (forcePathStyle) return `${base}/${bucket}/${key}`
    // virtual-host style: https://bucket.endpoint-host/key
    return `${base.replace('://', `://${bucket}.`)}/${key}`
  }
  if (forcePathStyle) return `https://s3.${region}.amazonaws.com/${bucket}/${key}`
  return `https://${bucket}.s3.${region}.amazonaws.com/${key}`
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

function parseDataUrl(dataUrl: string): { contentType: string; bytes: Buffer } | null {
  const match = /^data:([^;,]+);base64,([\s\S]+)$/.exec(dataUrl)
  if (!match) return null
  const bytes = Buffer.from(match[2], 'base64')
  if (bytes.length === 0) return null
  return { contentType: match[1], bytes }
}

function extensionFor(dataUrl: string): string {
  return EXTENSIONS[parseDataUrl(dataUrl)?.contentType ?? ''] ?? 'bin'
}

/**
 * Persist a single image (base64 data URL) and return the value to store in
 * the database: an https URL in S3 mode, or the data URL unchanged in
 * server mode (the existing workflow).
 *
 * @param keyPrefix logical folder, e.g. "strips/2026/12" or "sessions/K7QP"
 */
export async function persistImage(dataUrl: string, keyPrefix: string): Promise<string> {
  if (!s3Config) return dataUrl
  return uploadToS3(dataUrl, `${keyPrefix}/${randomUUID()}.${extensionFor(dataUrl)}`)
}

/**
 * Persist a list of images, preserving order (index in = index out).
 * Uses deterministic keys (…/a-0.jpg, …/a-1.jpg, …) so a session's photos
 * stay grouped and easy to browse in the bucket.
 */
export async function persistImages(
  dataUrls: string[],
  keyPrefix: string,
  side: 'a' | 'b',
): Promise<string[]> {
  if (!s3Config) return dataUrls

  const stored: string[] = []
  for (let i = 0; i < dataUrls.length; i++) {
    const dataUrl = dataUrls[i]!
    stored.push(await uploadToS3(dataUrl, `${keyPrefix}/${side}-${i}.${extensionFor(dataUrl)}`))
  }
  return stored
}

/** Upload one data URL under an exact object key; returns its public URL. */
async function uploadToS3(dataUrl: string, key: string): Promise<string> {
  if (!s3Config) return dataUrl

  const parsed = parseDataUrl(dataUrl)
  if (!parsed) {
    throw new Error('Only base64 image data URLs can be stored on S3.')
  }

  try {
    await getS3Client().send(
      new PutObjectCommand({
        Bucket: s3Config.bucket,
        Key: key,
        Body: parsed.bytes,
        ContentType: parsed.contentType,
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    )
  } catch (error) {
    // Fail loudly rather than silently falling back to huge DB rows.
    console.error(`Failed to upload photo to S3 (key ${key})`, error)
    throw new Error('Photo storage is unavailable right now.')
  }
  return s3PublicUrl(key)
}
