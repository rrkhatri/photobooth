import { drawHeart } from './strip'
import { POSE_PROMPTS, photoShapeRatio, type PhotoShapeId } from './types'

const PALETTES: [string, string][] = [
  ['#fecdd3', '#fda4af'],
  ['#fed7aa', '#fb7185'],
  ['#fde68a', '#fb923c'],
  ['#fbcfe8', '#f472b6'],
]

/**
 * Generate a cute placeholder photo (used when no camera is available,
 * or for trying the booth without a camera). The canvas matches the
 * session's photo shape so demo strips lay out like real ones.
 */
export async function renderDemoPhoto(
  index: number,
  photoShape: PhotoShapeId = 'landscape',
): Promise<string> {
  const [c1, c2] = PALETTES[index % PALETTES.length]
  const ratio = photoShapeRatio(photoShape)
  // long edge stays 720 — the shape only changes which side is long
  const W = ratio >= 1 ? 720 : Math.round(720 * ratio)
  const H = ratio >= 1 ? Math.round(720 / ratio) : 720
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  const gradient = ctx.createLinearGradient(0, 0, W, H)
  gradient.addColorStop(0, c1)
  gradient.addColorStop(1, c2)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, W, H)

  // soft vignette (scaled with the canvas)
  const outer = Math.round(Math.hypot(W, H) * 0.52)
  const vignette = ctx.createRadialGradient(W / 2, H / 2, Math.round(outer * 0.3), W / 2, H / 2, outer)
  vignette.addColorStop(0, 'rgba(255,255,255,0)')
  vignette.addColorStop(1, 'rgba(120,20,60,0.18)')
  ctx.fillStyle = vignette
  ctx.fillRect(0, 0, W, H)

  drawHeart(ctx, W / 2, Math.round(H * 0.4), Math.round(Math.min(W, H) * 0.28), 'rgba(255,255,255,0.45)')

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = 'rgba(255,255,255,0.98)'
  ctx.font = `bold ${Math.max(28, Math.round(W * 0.061))}px "Segoe UI", "Helvetica Neue", Arial, sans-serif`
  ctx.fillText(POSE_PROMPTS[index % POSE_PROMPTS.length], W / 2, Math.round(H * 0.78))

  ctx.fillStyle = 'rgba(255,255,255,0.75)'
  ctx.font = `500 ${Math.max(14, Math.round(W * 0.031))}px "Segoe UI", "Helvetica Neue", Arial, sans-serif`
  ctx.fillText('demo photo', W / 2, Math.round(H * 0.9))

  return canvas.toDataURL('image/jpeg', 0.9)
}
