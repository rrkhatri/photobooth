import type { BoothMode } from './types'

export interface StripInput {
  mode: BoothMode
  /** left column / first name (booth creator in couple mode) */
  nameA: string
  /** right column / second name (booth joiner in couple mode) */
  nameB?: string | null
  caption: string
  photosA: string[]
  photosB?: string[] | null
  date: Date
}

const SUPERSAMPLE = 2
const STRIP_W = 520
const EDGE = 34 // content margin, leaves room for the sprocket holes
const GAP = 12
const PHOTO_W = STRIP_W - EDGE * 2 // 452
const SOLO_PHOTO_H = Math.round((PHOTO_W * 3) / 4) // 339
const COUPLE_PHOTO_W = Math.floor((PHOTO_W - GAP) / 2) // 220
const COUPLE_PHOTO_H = Math.round((COUPLE_PHOTO_W * 3) / 4) // 165
const HEADER_H = 54
const NAMES_H = 24
const FOOTER_H = 118
const BRAND = 'BOOTH FOR TWO'

const ROSE = '#e11d48'
const INK = '#292524'
const SOFT = '#78716c'
const FAINT = '#a8a29e'
const SPROCKET = '#f1e7e4'

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not load a photo for the strip'))
    img.src = src
  })
}

/** Draw a small heart centered at (cx, cy). size ≈ full width. */
export function drawHeart(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string,
) {
  const s = size
  ctx.save()
  ctx.translate(cx, cy)
  ctx.beginPath()
  ctx.moveTo(0, -s * 0.28)
  ctx.bezierCurveTo(s * 0.5, -s * 0.85, s, -s * 0.1, 0, s * 0.6)
  ctx.bezierCurveTo(-s, -s * 0.1, -s * 0.5, -s * 0.85, 0, -s * 0.28)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  ctx.restore()
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function drawPhoto(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  ctx.save()
  roundRect(ctx, x, y, w, h, 12)
  ctx.clip()
  ctx.drawImage(img, x, y, w, h)
  ctx.restore()
  ctx.save()
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)'
  ctx.lineWidth = 1
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 12)
  ctx.stroke()
  ctx.restore()
}

function wrapCaption(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate
    } else {
      lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  if (lines.length > 2) {
    let last = lines[1]
    while (ctx.measureText(`${last}…`).width > maxWidth && last.length > 1) {
      last = last.slice(0, -1)
    }
    return [lines[0], `${last}…`]
  }
  return lines
}

/** Compose the classic photobooth strip onto a canvas. */
export async function renderStrip(input: StripInput): Promise<HTMLCanvasElement> {
  const couple =
    input.mode === 'couple' &&
    !!input.nameB &&
    !!input.photosB &&
    input.photosB.filter(Boolean).length >= 4 &&
    input.photosA.filter(Boolean).length >= 4

  const imgsA = await Promise.all(input.photosA.filter(Boolean).map(loadImage))
  const imgsB = couple ? await Promise.all(input.photosB!.filter(Boolean).map(loadImage)) : null

  const photoH = couple ? COUPLE_PHOTO_H : SOLO_PHOTO_H
  const photosTop = HEADER_H + (couple ? NAMES_H : 0) + 6
  const photosBlock = 4 * photoH + 3 * GAP
  const stripH = photosTop + photosBlock + FOOTER_H

  const canvas = document.createElement('canvas')
  canvas.width = STRIP_W * SUPERSAMPLE
  canvas.height = stripH * SUPERSAMPLE
  const ctx = canvas.getContext('2d')!
  ctx.scale(SUPERSAMPLE, SUPERSAMPLE)

  // paper
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, STRIP_W, stripH)

  // film sprocket holes on both edges
  ctx.fillStyle = SPROCKET
  for (let y = 12; y + 18 <= stripH - 8; y += 40) {
    roundRect(ctx, 8, y, 12, 18, 3)
    ctx.fill()
    roundRect(ctx, STRIP_W - 20, y, 12, 18, 3)
    ctx.fill()
  }

  // brand header
  ctx.save()
  ctx.fillStyle = ROSE
  ctx.font = 'bold 19px "Segoe UI", "Helvetica Neue", Arial, sans-serif'
  try {
    ctx.letterSpacing = '5px'
  } catch {
    /* older browsers: plain text is fine */
  }
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(BRAND, STRIP_W / 2, HEADER_H - 16)
  const brandWidth = ctx.measureText(BRAND).width
  drawHeart(ctx, STRIP_W / 2 - brandWidth / 2 - 16, HEADER_H - 16, 9, ROSE)
  drawHeart(ctx, STRIP_W / 2 + brandWidth / 2 + 16, HEADER_H - 16, 9, ROSE)
  ctx.restore()

  // column names (couple mode)
  if (couple && imgsB) {
    ctx.save()
    ctx.fillStyle = SOFT
    ctx.font = '500 14px "Segoe UI", "Helvetica Neue", Arial, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(input.nameA, EDGE + COUPLE_PHOTO_W / 2, HEADER_H + 14)
    ctx.fillText(input.nameB!, EDGE + COUPLE_PHOTO_W + GAP + COUPLE_PHOTO_W / 2, HEADER_H + 14)
    ctx.restore()
  }

  // photos
  for (let i = 0; i < 4; i++) {
    const y = photosTop + i * (photoH + GAP)
    if (couple && imgsB) {
      drawPhoto(ctx, imgsA[i], EDGE, y, COUPLE_PHOTO_W, COUPLE_PHOTO_H)
      drawPhoto(ctx, imgsB[i], EDGE + COUPLE_PHOTO_W + GAP, y, COUPLE_PHOTO_W, COUPLE_PHOTO_H)
    } else {
      drawPhoto(ctx, imgsA[i], EDGE, y, PHOTO_W, photoH)
    }
  }

  // footer
  const footerTop = photosTop + photosBlock + 14
  ctx.save()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'

  // caption
  ctx.fillStyle = INK
  ctx.font = '600 21px "Segoe UI", "Helvetica Neue", Arial, sans-serif'
  const captionLines = wrapCaption(ctx, input.caption || '', PHOTO_W - 20)
  if (captionLines.length === 1) {
    ctx.fillText(captionLines[0], STRIP_W / 2, footerTop + 22)
  } else {
    ctx.fillText(captionLines[0], STRIP_W / 2, footerTop + 18)
    ctx.fillText(captionLines[1], STRIP_W / 2, footerTop + 46)
  }

  // names + heart
  const namesY = footerTop + (captionLines.length === 1 ? 54 : 78)
  const nameFont = '500 16px "Segoe UI", "Helvetica Neue", Arial, sans-serif'
  if (couple && input.nameB) {
    ctx.font = nameFont
    ctx.fillStyle = SOFT
    const textA = input.nameA
    const textB = input.nameB
    const wA = ctx.measureText(textA).width
    const wB = ctx.measureText(textB).width
    const heartW = 11
    const total = wA + wB + heartW + 16
    let x = STRIP_W / 2 - total / 2
    ctx.textAlign = 'left'
    ctx.fillText(textA, x, namesY)
    x += wA + 9
    drawHeart(ctx, x + heartW / 2, namesY - 6, heartW, ROSE)
    x += heartW + 9
    ctx.fillStyle = SOFT
    ctx.fillText(textB, x, namesY)
  } else if (input.nameA && input.nameA !== 'Me') {
    // solo strips have no entered name — keep the footer clean
    ctx.font = nameFont
    ctx.fillStyle = SOFT
    ctx.fillText(input.nameA, STRIP_W / 2, namesY)
  }

  // date
  const dateY = stripH - 22
  ctx.textAlign = 'center'
  ctx.fillStyle = FAINT
  ctx.font = '400 12px "Segoe UI", "Helvetica Neue", Arial, sans-serif'
  try {
    ctx.letterSpacing = '2.5px'
  } catch {
    /* older browsers: plain text is fine */
  }
  const stamp = input.date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
  ctx.fillText(stamp.toUpperCase(), STRIP_W / 2, dateY)
  ctx.restore()

  return canvas
}

export function stripToPng(canvas: HTMLCanvasElement): string {
  return canvas.toDataURL('image/png')
}

export function stripToJpeg(canvas: HTMLCanvasElement): string {
  return canvas.toDataURL('image/jpeg', 0.92)
}

export function downloadDataUrl(dataUrl: string, filename: string) {
  const a = document.createElement('a')
  a.href = dataUrl
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
}
