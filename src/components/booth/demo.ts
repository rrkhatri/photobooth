import { drawHeart } from './strip'
import { POSE_PROMPTS } from './types'

const PALETTES: [string, string][] = [
  ['#fecdd3', '#fda4af'],
  ['#fed7aa', '#fb7185'],
  ['#fde68a', '#fb923c'],
  ['#fbcfe8', '#f472b6'],
]

/**
 * Generate a cute placeholder photo (used when no camera is available,
 * or for trying the booth without a camera).
 */
export async function renderDemoPhoto(index: number): Promise<string> {
  const [c1, c2] = PALETTES[index % PALETTES.length]
  const W = 720
  const H = 540
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  const gradient = ctx.createLinearGradient(0, 0, W, H)
  gradient.addColorStop(0, c1)
  gradient.addColorStop(1, c2)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, W, H)

  // soft vignette
  const vignette = ctx.createRadialGradient(W / 2, H / 2, 140, W / 2, H / 2, 470)
  vignette.addColorStop(0, 'rgba(255,255,255,0)')
  vignette.addColorStop(1, 'rgba(120,20,60,0.18)')
  ctx.fillStyle = vignette
  ctx.fillRect(0, 0, W, H)

  drawHeart(ctx, W / 2, 220, 150, 'rgba(255,255,255,0.45)')

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = 'rgba(255,255,255,0.98)'
  ctx.font = 'bold 44px "Segoe UI", "Helvetica Neue", Arial, sans-serif'
  ctx.fillText(POSE_PROMPTS[index % POSE_PROMPTS.length], W / 2, 425)

  ctx.fillStyle = 'rgba(255,255,255,0.75)'
  ctx.font = '500 22px "Segoe UI", "Helvetica Neue", Arial, sans-serif'
  ctx.fillText('demo photo', W / 2, 490)

  return canvas.toDataURL('image/jpeg', 0.9)
}
