/**
 * Migrate legacy inline images out of MySQL into file storage.
 *
 * Old deployments stored photos as base64 data URLs inside MySQL columns
 * (Strip.image, BoothSession.photosA/photosB). This script moves them onto
 * the currently configured storage backend (local disk or S3 — exactly like
 * new uploads), creates the matching Photo rows, and then NULLs the legacy
 * columns so the database keeps metadata only.
 *
 * Usage:
 *   DATABASE_URL="mysql://…" bun scripts/migrate-inline-photos.ts [--dry-run]
 *
 * Behaviour:
 *   • Idempotent — rows without inline data (or with existing Photo rows)
 *     are skipped, so interrupted runs can simply be restarted.
 *   • Migrated session photos inherit the session's expiry; a session whose
 *     hard lifetime already elapsed gets its lifetime re-armed from now
 *     (use --no-rewind to keep the old deadline instead).
 *   • Legacy https URLs (old public-bucket setups) are left in place — they
 *     keep rendering; only base64 data URLs are moved.
 */
import { PrismaClient } from '@prisma/client'
import { uploadPhoto, validatePhotoBatch } from '../src/lib/photos'
import { InvalidPhotoError } from '../src/lib/storage'
import { hardExpiryFrom, stripRetentionMs } from '../src/lib/expiry'

const db = new PrismaClient()

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const rewind = !args.includes('--no-rewind')

function parseArray(raw: string | null): string[] {
  if (!raw) return []
  try {
    const value = JSON.parse(raw) as unknown
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

async function main() {
  console.log(
    dryRun ? '== dry run — nothing will be written ==' : '== migrating inline photos to file storage ==',
  )

  /* ---------------- gallery strips ---------------- */
  const strips = await db.strip.findMany({ where: { image: { startsWith: 'data:' } } })
  console.log(`strips with inline composites: ${strips.length}`)
  let stripCount = 0

  for (const strip of strips) {
    const existing = await db.photo.findFirst({ where: { stripId: strip.id } })
    if (existing) {
      console.log(`  strip ${strip.id}: already migrated — clearing legacy column`)
      if (!dryRun) await db.strip.update({ where: { id: strip.id }, data: { image: null } })
      continue
    }
    try {
      const [parsed] = validatePhotoBatch([strip.image!])
      const retention = stripRetentionMs()
      if (!dryRun) {
        await uploadPhoto(parsed!, {
          keyPrefix: 'strips',
          kind: 'generated',
          stripId: strip.id,
          expiresAt: retention === null ? null : new Date(Date.now() + retention),
        })
        await db.strip.update({ where: { id: strip.id }, data: { image: null } })
      }
      stripCount++
      console.log(`  strip ${strip.id}: migrated`)
    } catch (error) {
      const message = error instanceof InvalidPhotoError ? error.message : 'storage failure'
      console.error(`  strip ${strip.id}: SKIPPED (${message})`)
    }
  }

  /* ---------------- booth sessions ---------------- */
  const sessions = await db.boothSession.findMany({
    where: {
      OR: [{ photosA: { contains: 'data:' } }, { photosB: { contains: 'data:' } }],
    },
  })

  let sessionCount = 0
  for (const session of sessions) {
    const photosA = parseArray(session.photosA)
    const photosB = parseArray(session.photosB)
    const inlineA = photosA.filter((value) => value.startsWith('data:'))
    const inlineB = photosB.filter((value) => value.startsWith('data:'))
    if (inlineA.length === 0 && inlineB.length === 0) continue

    const existing = await db.photo.findMany({ where: { sessionId: session.id } })
    const hasA = existing.some((p) => p.side === 'a')
    const hasB = existing.some((p) => p.side === 'b')

    console.log(
      `  session ${session.code}: inline A=${inlineA.length} B=${inlineB.length}` +
        ` (rows already present: A=${hasA} B=${hasB})`,
    )

    if (!dryRun && rewind) {
      // Re-arm the hard lifetime so freshly migrated photos stay available
      // for the configured window instead of expiring instantly.
      await db.boothSession.update({
        where: { id: session.id },
        data: { hardExpiresAt: hardExpiryFrom(new Date()) },
      })
    }

    for (const side of ['a', 'b'] as const) {
      const values = side === 'a' ? photosA : photosB
      const alreadyMigrated = side === 'a' ? hasA : hasB
      if (alreadyMigrated) {
        if (!dryRun && values.length > 0) {
          await db.boothSession.update({
            where: { id: session.id },
            data: side === 'a' ? { photosA: null } : { photosB: null },
          })
        }
        continue
      }
      const inline = values.filter((value) => value.startsWith('data:'))
      if (inline.length === 0) continue
      try {
        const parsed = validatePhotoBatch(inline)
        for (let i = 0; i < parsed.length; i++) {
          if (!dryRun) {
            await uploadPhoto(parsed[i]!, {
              keyPrefix: 'sessions',
              kind: 'original',
              sessionId: session.id,
              side,
              position: i,
            })
          }
        }
        if (!dryRun) {
          await db.boothSession.update({
            where: { id: session.id },
            data: side === 'a' ? { photosA: null } : { photosB: null },
          })
        }
      } catch (error) {
        const message = error instanceof InvalidPhotoError ? error.message : 'storage failure'
        console.error(`  session ${session.code} side ${side}: SKIPPED (${message})`)
      }
    }
    sessionCount++
  }

  console.log(
    `\ndone: ${stripCount} strip(s) and ${sessionCount} session(s) migrated${dryRun ? ' (dry run)' : ''}`,
  )
  await db.$disconnect()
}

main().catch(async (error) => {
  console.error('migration failed:', error)
  await db.$disconnect().catch(() => {})
  process.exit(1)
})
