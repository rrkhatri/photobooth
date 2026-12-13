import type { BoothMode, CardDesignId, PhotoShapeId, SpacingId } from './types'
import { photoShapeRatio, spacingGap } from './types'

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
  /** space between the two photo columns (couple strips only) */
  spacing?: SpacingId
  /** the shape the photos were captured in — portrait / landscape / square.
      Only used as a fallback: the cell ratio is normally read off the photos
      themselves, so legacy strips keep rendering exactly as before. */
  photoShape?: PhotoShapeId | null
}

const SUPERSAMPLE = 2
const STRIP_W = 520
const EDGE = 34 // content margin, leaves room for the sprocket holes
const GAP = 12
const PHOTO_W = STRIP_W - EDGE * 2 // 452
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
type EdgeStyle = 'sprocket' | 'hearts' | 'dots' | 'stars' | 'stitch' | 'confetti' | 'none'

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
  mint: {
    paper: '#ecfdf5',
    brand: '#059669',
    ink: '#064e3b',
    soft: '#047857',
    faint: 'rgba(4, 120, 87, 0.72)',
    edge: '#6ee7b7',
    edgeStyle: 'dots',
    photoRadius: 14,
    photoStroke: 'rgba(5, 150, 105, 0.24)',
    matte: false,
    heart: '#059669',
  },
  lavender: {
    paper: '#f5f3ff',
    brand: '#7c3aed',
    ink: '#3b0764',
    soft: '#6d28d9',
    faint: 'rgba(109, 40, 217, 0.66)',
    edge: 'rgba(139, 92, 246, 0.42)',
    edgeStyle: 'hearts',
    photoRadius: 14,
    photoStroke: 'rgba(109, 40, 217, 0.22)',
    matte: false,
    heart: '#7c3aed',
  },
  neon: {
    paper: '#1a0b26',
    brand: '#f472b6',
    ink: '#fdf4ff',
    soft: '#e9d5ff',
    faint: '#d8b4fe',
    edge: '#a78bfa',
    edgeStyle: 'stars',
    photoRadius: 12,
    photoStroke: 'rgba(244, 114, 182, 0.38)',
    matte: false,
    heart: '#f472b6',
  },
  kraft: {
    paper: '#e5cfa8',
    brand: '#7c4a21',
    ink: '#432818',
    soft: '#6b4423',
    faint: 'rgba(107, 68, 35, 0.8)',
    edge: '#b08d5c',
    edgeStyle: 'stitch',
    photoRadius: 6,
    photoStroke: 'rgba(107, 68, 35, 0.3)',
    matte: false,
    heart: '#7c4a21',
  },
  onyx: {
    paper: '#131313',
    brand: '#fafafa',
    ink: '#f5f5f5',
    soft: '#d4d4d4',
    faint: '#a3a3a3',
    edge: '#404040',
    edgeStyle: 'sprocket',
    photoRadius: 10,
    photoStroke: 'rgba(255, 255, 255, 0.22)',
    matte: false,
    heart: '#fafafa',
  },
  confetti: {
    paper: '#fffbeb',
    brand: '#db2777',
    ink: '#500724',
    soft: '#be185d',
    faint: 'rgba(190, 24, 93, 0.68)',
    edge: '#f472b6',
    edgeStyle: 'confetti',
    photoRadius: 12,
    photoStroke: 'rgba(190, 24, 93, 0.2)',
    matte: false,
    heart: '#db2777',
  },
  peach: {
    paper: '#fff1e6',
    brand: '#ea580c',
    ink: '#431407',
    soft: '#c2410c',
    faint: 'rgba(194, 65, 12, 0.72)',
    edge: 'rgba(249, 115, 22, 0.42)',
    edgeStyle: 'hearts',
    photoRadius: 14,
    photoStroke: 'rgba(194, 65, 12, 0.22)',
    matte: false,
    heart: '#ea580c',
  },
}

/** Decoded-photo cache — makes card-design switches render instantly. */
const imageCache = new Map<string, HTMLImageElement>()

/** Why a photo could not be loaded for the strip. */
export type PhotoLoadFailure = 'expired' | 'missing' | 'network'

export class PhotoLoadError extends Error {
  reason: PhotoLoadFailure
  constructor(reason: PhotoLoadFailure, message: string) {
    super(message)
    this.reason = reason
  }
}

/** After an <img> fails, ask the photo route why (it explains itself in JSON). */
async function classifyPhotoFailure(src: string): Promise<PhotoLoadFailure> {
  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 5000)
    try {
      const response = await fetch(src, { cache: 'no-store', signal: controller.signal })
      if (response.status === 410) return 'expired'
      if (response.status === 404) return 'missing'
      return 'network'
    } finally {
      clearTimeout(timeout)
    }
  } catch {
    return 'network'
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(src)
  if (cached) return Promise.resolve(cached)
  return new Promise((resolve, reject) => {
    const img = new Image()
    // Photos can live on S3 (when the AWS envs are configured). Loading
    // remote images with CORS keeps the compositor canvas untainted so
    // exports (toDataURL / download) keep working — the bucket must allow
    // GET requests from this app's origin, see DEPLOYMENT.md. Data URLs
    // never touch the network and don't need it.
    if (/^https?:\/\//i.test(src)) img.crossOrigin = 'anonymous'
    img.onload = () => {
      imageCache.set(src, img)
      resolve(img)
    }
    img.onerror = () => {
      // Ask the server what happened, so the UI can say something honest
      // (photos expired vs missing from storage vs a network hiccup).
      void classifyPhotoFailure(src).then((reason) =>
        reject(
          new PhotoLoadError(
            reason,
            reason === 'expired'
              ? "This booth's photos have expired and were removed."
              : reason === 'missing'
                ? 'Some photos are missing from the server storage.'
                : 'Could not load a photo for the strip.',
          ),
        ),
      )
    }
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

/** Draw a little four-point sparkle centered at (cx, cy), radius r. */
function drawSparkle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
) {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.beginPath()
  ctx.moveTo(0, -r)
  ctx.quadraticCurveTo(0, 0, r, 0)
  ctx.quadraticCurveTo(0, 0, 0, r)
  ctx.quadraticCurveTo(0, 0, -r, 0)
  ctx.quadraticCurveTo(0, 0, 0, -r)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  ctx.restore()
}

/** Deterministic confetti sprinkle colors for the confetti edge. */
const CONFETTI_COLORS = ['#f472b6', '#fbbf24', '#34d399', '#a78bfa', '#fb7185', '#f97316']

/** Paint the strip edge decorations — sprockets, hearts, dots, sparkles,
    stitches or confetti sprinkles, depending on the design. */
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
  } else if (theme.edgeStyle === 'stars') {
    for (let y = 20, i = 0; y <= stripH - 16; y += 36, i++) {
      const r = i % 2 === 0 ? 7 : 4.5
      drawSparkle(ctx, 22, y, r, theme.edge)
      drawSparkle(ctx, STRIP_W - 22, y + 12, r, theme.edge)
    }
  } else if (theme.edgeStyle === 'stitch') {
    ctx.strokeStyle = theme.edge
    ctx.lineWidth = 2
    ctx.setLineDash([7, 6])
    ctx.beginPath()
    ctx.moveTo(16, 12)
    ctx.lineTo(16, stripH - 12)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(STRIP_W - 16, 12)
    ctx.lineTo(STRIP_W - 16, stripH - 12)
    ctx.stroke()
    ctx.setLineDash([])
  } else if (theme.edgeStyle === 'confetti') {
    let color = 0
    for (let y = 14; y <= stripH - 14; y += 22) {
      ctx.fillStyle = CONFETTI_COLORS[color % CONFETTI_COLORS.length]!
      const size = color % 2 === 0 ? 3.4 : 2.4
      ctx.beginPath()
      ctx.arc(15, y, size, 0, Math.PI * 2)
      ctx.fill()
      color++
      ctx.fillStyle = CONFETTI_COLORS[color % CONFETTI_COLORS.length]!
      ctx.beginPath()
      ctx.arc(STRIP_W - 15, y + 11, size, 0, Math.PI * 2)
      ctx.fill()
      color++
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

/** Compose the classic photobooth strip onto a canvas — works for any
    layout of 2, 4, 6 or 8 photos (both sides need the same count in couple
    mode). Photo cells take the shape the photos were captured in (portrait,
    landscape or square), so the strip height follows the shape. */
export async function renderStrip(input: StripInput): Promise<HTMLCanvasElement> {
  const countA = input.photosA.filter(Boolean).length
  const countB = input.photosB?.filter(Boolean).length ?? 0
  const couple = input.mode === 'couple' && !!input.nameB && !!input.photosB && countA >= 1 && countB >= 1
  const count = Math.max(1, couple ? Math.min(countA, countB) : countA)

  const theme = THEMES[input.design ?? 'classic']
  const imgsA = await Promise.all(input.photosA.filter(Boolean).map(loadImage))
  const imgsB = couple ? await Promise.all(input.photosB!.filter(Boolean).map(loadImage)) : null

  // The photo cells follow the shape the photos were actually captured in:
  // read it off the first photo's natural size, falling back to the declared
  // session shape. Every photo in a session shares one shape by construction.
  const natural = imgsA[0] ? imgsA[0].naturalWidth / imgsA[0].naturalHeight : Number.NaN
  const photoRatio =
    Number.isFinite(natural) && natural > 0 ? natural : photoShapeRatio(input.photoShape)

  // couple layout: photo width follows the chosen space between the columns
  const coupleGap = couple ? spacingGap(input.spacing ?? 'classic') : 0
  const couplePhotoW = Math.floor((PHOTO_W - coupleGap) / 2)
  const couplePhotoH = Math.round(couplePhotoW / photoRatio)
  const soloPhotoH = Math.round(PHOTO_W / photoRatio)

  const photoH = couple ? couplePhotoH : soloPhotoH
  const photosTop = HEADER_H + (couple ? NAMES_H : 0) + 6
  const photosBlock = count * photoH + (count - 1) * GAP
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
    ctx.fillText(input.nameA, EDGE + couplePhotoW / 2, HEADER_H + 14)
    ctx.fillText(input.nameB!, EDGE + couplePhotoW + coupleGap + couplePhotoW / 2, HEADER_H + 14)
    ctx.restore()
  }

  // photos
  if (theme.matte) {
    for (let i = 0; i < count; i++) {
      const y = photosTop + i * (photoH + GAP)
      if (couple && imgsB) {
        drawMatte(ctx, EDGE, y, couplePhotoW, couplePhotoH)
        drawMatte(ctx, EDGE + couplePhotoW + coupleGap, y, couplePhotoW, couplePhotoH)
      } else {
        drawMatte(ctx, EDGE, y, PHOTO_W, photoH)
      }
    }
  }
  for (let i = 0; i < count; i++) {
    const y = photosTop + i * (photoH + GAP)
    if (couple && imgsB) {
      drawPhoto(ctx, imgsA[i]!, EDGE, y, couplePhotoW, couplePhotoH, theme)
      drawPhoto(ctx, imgsB[i]!, EDGE + couplePhotoW + coupleGap, y, couplePhotoW, couplePhotoH, theme)
    } else {
      drawPhoto(ctx, imgsA[i]!, EDGE, y, PHOTO_W, photoH, theme)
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
