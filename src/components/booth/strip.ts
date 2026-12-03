import type { BoothMode, CardDesignId } from './types'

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
  /** which card design to print the strip on */
  design?: CardDesignId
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

/* ---------- card designs ---------- */

/** how the strip edges are decorated */
type EdgeStyle = 'sprocket' | 'hearts' | 'dots' | 'none'

interface CardTheme {
  /** paper background of the strip */
  paper: string
  /** brand header text + flanking hearts */
  brand: string
  /** caption color */
  ink: string
  /** column names / footer names */
  soft: string
  /** date stamp */
  faint: string
  /** edge decoration color (sprocket holes, hearts or dots) */
  edge: string
  edgeStyle: EdgeStyle
  /** corner radius of each photo */
  photoRadius: number
  /** stroke around each photo */
  photoStroke: string
  /** white matted frame behind each photo (polaroid look) */
  matte: boolean
  /** the little heart between the two names in the footer */
  heart: string
}

const THEMES: Record<CardDesignId, CardTheme> = {
  classic: {
    paper: '#ffffff',
    brand: ROSE,
    ink: INK,
    soft: SOFT,
    faint: FAINT,
    edge: SPROCKET,
    edgeStyle: 'sprocket',
    photoRadius: 12,
    photoStroke: 'rgba(0, 0, 0, 0.08)',
    matte: false,
    heart: ROSE,
  },
  loveletter: {
    paper: '#fff1f2',
    brand: '#be123c',
    ink: '#4c0519',
    soft: '#9d174d',
    faint: 'rgba(190, 18, 60, 0.62)',
    edge: 'rgba(244, 63, 94, 0.34)',
    edgeStyle: 'hearts',
    photoRadius: 14,
    photoStroke: 'rgba(190, 18, 60, 0.22)',
    matte: false,
    heart: '#e11d48',
  },
  midnight: {
    paper: '#211d33',
    brand: '#fb7185',
    ink: '#f5f5f4',
    soft: '#d6d3d1',
    faint: '#c9c2bc',
    edge: '#3a3450',
    edgeStyle: 'sprocket',
    photoRadius: 12,
    photoStroke: 'rgba(255, 255, 255, 0.16)',
    matte: false,
    heart: '#fb7185',
  },
  polaroid: {
    paper: '#fbf3e2',
    brand: '#b45309',
    ink: '#292524',
    soft: '#78716c',
    faint: '#a18a68',
    edge: 'transparent',
    edgeStyle: 'none',
    photoRadius: 5,
    photoStroke: 'rgba(0, 0, 0, 0.05)',
    matte: true,
    heart: '#d97706',
  },
  retro: {
    paper: '#f8eed8',
    brand: '#c2410c',
    ink: '#431407',
    soft: '#7c2d12',
    faint: 'rgba(124, 45, 18, 0.75)',
    edge: '#e7c8a1',
    edgeStyle: 'dots',
    photoRadius: 10,
    photoStroke: 'rgba(120, 53, 15, 0.28)',
    matte: false,
    heart: '#c2410c',
  },
}

/** Decoded-photo cache — makes card-design switches render instantly. */
const imageCache = new Map<string, HTMLImageElement>()

function loadImage(src: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(src)
  if (cached) return Promise.resolve(cached)
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      imageCache.set(src, img)
      resolve(img)
    }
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

/** White matted frame behind a photo (polaroid design) — all mattes are drawn
    before the photos so shadows never paint over a neighbouring matte. */
function drawMatte(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  ctx.save()
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = 'rgba(146, 98, 34, 0.22)'
  ctx.lineWidth = 1
  ctx.shadowColor = 'rgba(120, 72, 20, 0.22)'
  ctx.shadowBlur = 8
  ctx.shadowOffsetY = 2
  roundRect(ctx, x - 9, y - 9, w + 18, h + 18, 8)
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.stroke()
  ctx.restore()
}

function drawPhoto(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
  theme: CardTheme,
) {
  ctx.save()
  roundRect(ctx, x, y, w, h, theme.photoRadius)
  ctx.clip()
  ctx.drawImage(img, x, y, w, h)
  ctx.restore()
  ctx.save()
  ctx.strokeStyle = theme.photoStroke
  ctx.lineWidth = 1
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, theme.photoRadius)
  ctx.stroke()
  ctx.restore()
}

/** Paint the strip edge decorations — sprocket holes, hearts or dots. */
function drawEdges(ctx: CanvasRenderingContext2D, theme: CardTheme, stripH: number) {
  if (theme.edgeStyle === 'none') return
  ctx.save()
  if (theme.edgeStyle === 'hearts') {
    for (let y = 18; y <= stripH - 16; y += 34) {
      drawHeart(ctx, 21, y, 10, theme.edge)
      drawHeart(ctx, STRIP_W - 21, y, 10, theme.edge)
    }
  } else if (theme.edgeStyle === 'dots') {
    ctx.fillStyle = theme.edge
    for (let y = 14; y <= stripH - 14; y += 26) {
      ctx.beginPath()
      ctx.arc(14, y, 4, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(STRIP_W - 14, y, 4, 0, Math.PI * 2)
      ctx.fill()
    }
  } else {
    ctx.fillStyle = theme.edge
    for (let y = 12; y + 18 <= stripH - 8; y += 40) {
      roundRect(ctx, 8, y, 12, 18, 3)
      ctx.fill()
      roundRect(ctx, STRIP_W - 20, y, 12, 18, 3)
      ctx.fill()
    }
  }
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

  const theme = THEMES[input.design ?? 'classic']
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
  ctx.fillStyle = theme.paper
  ctx.fillRect(0, 0, STRIP_W, stripH)

  // edge decorations (film sprockets, hearts or dots, depending on the design)
  drawEdges(ctx, theme, stripH)

  // brand header
  ctx.save()
  ctx.fillStyle = theme.brand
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
  drawHeart(ctx, STRIP_W / 2 - brandWidth / 2 - 16, HEADER_H - 16, 9, theme.brand)
  drawHeart(ctx, STRIP_W / 2 + brandWidth / 2 + 16, HEADER_H - 16, 9, theme.brand)
  ctx.restore()

  // column names (couple mode)
  if (couple && imgsB) {
    ctx.save()
    ctx.fillStyle = theme.soft
    ctx.font = '500 14px "Segoe UI", "Helvetica Neue", Arial, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(input.nameA, EDGE + COUPLE_PHOTO_W / 2, HEADER_H + 14)
    ctx.fillText(input.nameB!, EDGE + COUPLE_PHOTO_W + GAP + COUPLE_PHOTO_W / 2, HEADER_H + 14)
    ctx.restore()
  }

  // photos
  if (theme.matte) {
    for (let i = 0; i < 4; i++) {
      const y = photosTop + i * (photoH + GAP)
      if (couple && imgsB) {
        drawMatte(ctx, EDGE, y, COUPLE_PHOTO_W, COUPLE_PHOTO_H)
        drawMatte(ctx, EDGE + COUPLE_PHOTO_W + GAP, y, COUPLE_PHOTO_W, COUPLE_PHOTO_H)
      } else {
        drawMatte(ctx, EDGE, y, PHOTO_W, photoH)
      }
    }
  }
  for (let i = 0; i < 4; i++) {
    const y = photosTop + i * (photoH + GAP)
    if (couple && imgsB) {
      drawPhoto(ctx, imgsA[i], EDGE, y, COUPLE_PHOTO_W, COUPLE_PHOTO_H, theme)
      drawPhoto(ctx, imgsB[i], EDGE + COUPLE_PHOTO_W + GAP, y, COUPLE_PHOTO_W, COUPLE_PHOTO_H, theme)
    } else {
      drawPhoto(ctx, imgsA[i], EDGE, y, PHOTO_W, photoH, theme)
    }
  }

  // footer
  const footerTop = photosTop + photosBlock + 14
  ctx.save()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'

  // caption
  ctx.fillStyle = theme.ink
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
    ctx.fillStyle = theme.soft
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
    drawHeart(ctx, x + heartW / 2, namesY - 6, heartW, theme.heart)
    x += heartW + 9
    ctx.fillStyle = theme.soft
    ctx.fillText(textB, x, namesY)
  } else if (input.nameA && input.nameA !== 'Me') {
    // solo strips have no entered name — keep the footer clean
    ctx.font = nameFont
    ctx.fillStyle = theme.soft
    ctx.fillText(input.nameA, STRIP_W / 2, namesY)
  }

  // date
  const dateY = stripH - 22
  ctx.textAlign = 'center'
  ctx.fillStyle = theme.faint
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
