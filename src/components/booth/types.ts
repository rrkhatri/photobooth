export type BoothMode = 'solo' | 'couple' | 'pass'

export type View = 'home' | 'waiting' | 'booth' | 'result' | 'gallery' | 'share'

/* ---------- capture pacing ---------- */

/** Default wait between shots, in seconds */
export const DEFAULT_GAP_SECONDS = 5
export const MIN_GAP_SECONDS = 1
export const MAX_GAP_SECONDS = 30

export function clampGapSeconds(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_GAP_SECONDS
  return Math.min(MAX_GAP_SECONDS, Math.max(MIN_GAP_SECONDS, Math.round(value)))
}

/* ---------- strip layout (photos per session) ---------- */

/** How many photos a strip can hold — pickable before the session starts */
export const LAYOUT_OPTIONS = [2, 4, 6, 8] as const
export type LayoutOption = (typeof LAYOUT_OPTIONS)[number]

/** The default layout: a classic 4-shot strip */
export const DEFAULT_SHOT_COUNT: LayoutOption = 4

export function isLayoutOption(value: number): value is LayoutOption {
  return (LAYOUT_OPTIONS as readonly number[]).includes(value)
}

/** Snap any number to the closest allowed layout (falls back to the default) */
export function clampShotCount(value: number): LayoutOption {
  if (!Number.isFinite(value)) return DEFAULT_SHOT_COUNT
  const allowed = LAYOUT_OPTIONS as readonly number[]
  return allowed.reduce((best, option) =>
    Math.abs(option - value) < Math.abs(best - value) ? option : best,
  ) as LayoutOption
}

/** The localStorage key remembering the last chosen layout */
export const SHOT_COUNT_STORAGE_KEY = 'booth-shot-count'

/* ---------- photo shapes ---------- */

/**
 * The shape every photo in a session is captured in — portrait, landscape or
 * square. Whichever partner configures the session picks once; the other
 * side's photos are taken in the same shape (they get no choice of their own).
 */
export type PhotoShapeId = 'portrait' | 'landscape' | 'square'

export interface PhotoShapeDef {
  id: PhotoShapeId
  name: string
  /** width : height as a plain number (w/h) — used by the capture crop and strip cells */
  ratio: number
  /** the same ratio as a CSS `aspect-ratio` value, e.g. '3 / 4' */
  ratioCss: string
  hint: string
}

export const PHOTO_SHAPES: PhotoShapeDef[] = [
  {
    id: 'portrait',
    name: 'Portrait',
    ratio: 3 / 4,
    ratioCss: '3 / 4',
    hint: 'Tall 3:4 — the classic photobooth proportion',
  },
  {
    id: 'landscape',
    name: 'Landscape',
    ratio: 4 / 3,
    ratioCss: '4 / 3',
    hint: 'Wide 4:3 — room for the scenery behind you',
  },
  {
    id: 'square',
    name: 'Square',
    ratio: 1,
    ratioCss: '1 / 1',
    hint: 'Neat 1:1 — social-feed ready',
  },
]

/** The default keeps today's behaviour: photos come out 4:3 landscape */
export const DEFAULT_PHOTO_SHAPE: PhotoShapeId = 'landscape'

export function isPhotoShapeId(value: unknown): value is PhotoShapeId {
  return typeof value === 'string' && PHOTO_SHAPES.some((shape) => shape.id === value)
}

/** Snap any value to a valid shape id (falls back to the default) */
export function clampPhotoShape(value: unknown): PhotoShapeId {
  return isPhotoShapeId(value) ? value : DEFAULT_PHOTO_SHAPE
}

/** w/h ratio for a shape id (falls back to the default shape's ratio) */
export function photoShapeRatio(id: PhotoShapeId | string | null | undefined): number {
  return PHOTO_SHAPES.find((shape) => shape.id === id)?.ratio ?? 4 / 3
}

/** CSS aspect-ratio value ('3 / 4') for a shape id */
export function photoShapeCss(id: PhotoShapeId | string | null | undefined): string {
  return PHOTO_SHAPES.find((shape) => shape.id === id)?.ratioCss ?? '4 / 3'
}

/** The localStorage key remembering the last chosen shape */
export const PHOTO_SHAPE_STORAGE_KEY = 'booth-photo-shape'

/* ---------- "pass the booth" sessions ---------- */

export interface PassSessionAwaiting {
  status: 'awaiting-partner'
  code: string
  nameA: string
  gapSeconds: number
  /** how many photos the creator picked for this strip */
  shotCount: number
  /** the shape the creator picked — the partner's photos are taken in it too */
  photoShape: PhotoShapeId
  /** the creator's finished photos — shown to the partner so they can match the vibe */
  photosA: string[]
  createdAt: string
}

export interface PassSessionComplete {
  status: 'complete'
  code: string
  nameA: string
  nameB: string | null
  gapSeconds: number
  shotCount: number
  /** the shape both halves of the strip were taken in */
  photoShape: PhotoShapeId
  photosA: string[]
  photosB: string[]
  createdAt: string
  completedAt: string
  /** when the photo files expire (server-computed countdown), if running */
  expiresAt?: string | null
}

/** Both sides finished, but the photo files have since expired and been
 *  deleted — only the session metadata remains. */
export interface PassSessionExpired {
  status: 'expired'
  code: string
  nameA: string
  nameB: string | null
  createdAt: string
  completedAt: string
}

export type PassSession = PassSessionAwaiting | PassSessionComplete | PassSessionExpired

/* ---------- live camera filters ---------- */

/**
 * Filter recipes are plain numbers so the same look can be rebuilt at any
 * intensity: 1.0 is the classic full-strength effect, 0 turns it off, and
 * everything in between blends toward the original camera image.
 */
export interface FilterRecipe {
  /** 0..1 — amount of desaturation */
  grayscale?: number
  /** 0..1 — amount of sepia toning */
  sepia?: number
  /** multiplier around 1 (1.5 = 50% more punch) */
  saturate?: number
  /** multiplier around 1 */
  contrast?: number
  /** multiplier around 1 */
  brightness?: number
  /** degrees of hue rotation (negative = warmer pinks) */
  hueRotate?: number
  /** soft blur in px */
  blur?: number
  /** 0..1 — fun inverted look */
  invert?: number
}

export interface FilterDef {
  id: string
  name: string
  /** tiny gradient chip preview shown in the filter picker */
  swatch: string
  recipe: FilterRecipe
}

/** Live camera filters — the same CSS is applied via ctx.filter when capturing */
export const FILTERS: FilterDef[] = [
  { id: 'original', name: 'Original', swatch: 'linear-gradient(135deg, #e7e5e4, #a8a29e)', recipe: {} },
  { id: 'noir', name: 'Noir', swatch: 'linear-gradient(135deg, #f5f5f4, #292524)', recipe: { grayscale: 1, contrast: 1.18, brightness: 1.05 } },
  { id: 'ink', name: 'Ink', swatch: 'linear-gradient(135deg, #e7e5e4, #1c1917)', recipe: { grayscale: 1, contrast: 1.4, brightness: 0.92 } },
  { id: 'mono', name: 'Mono', swatch: 'linear-gradient(135deg, #d6d3d1, #78716c)', recipe: { grayscale: 1, contrast: 1.05 } },
  { id: 'vintage', name: 'Vintage', swatch: 'linear-gradient(135deg, #fde8cd, #c8a27a)', recipe: { sepia: 0.55, contrast: 1.05, saturate: 1.2, brightness: 1.02 } },
  { id: 'golden', name: 'Golden hour', swatch: 'linear-gradient(135deg, #fde68a, #f59e0b)', recipe: { sepia: 0.35, saturate: 1.5, brightness: 1.06, contrast: 1.02 } },
  { id: 'sunset', name: 'Sunset', swatch: 'linear-gradient(135deg, #fecaca, #f97316)', recipe: { sepia: 0.32, saturate: 1.35, hueRotate: -18, brightness: 1.04 } },
  { id: 'blush', name: 'Blush', swatch: 'linear-gradient(135deg, #fce7f3, #f9a8d4)', recipe: { saturate: 1.25, hueRotate: -12, brightness: 1.08, contrast: 0.95 } },
  { id: 'bubblegum', name: 'Bubblegum', swatch: 'linear-gradient(135deg, #fbcfe8, #ec4899)', recipe: { saturate: 1.5, hueRotate: -25, brightness: 1.1 } },
  { id: 'lavender', name: 'Lavender', swatch: 'linear-gradient(135deg, #ede9fe, #c4b5fd)', recipe: { sepia: 0.3, hueRotate: 225, saturate: 1.15, brightness: 1.08 } },
  { id: 'arctic', name: 'Arctic', swatch: 'linear-gradient(135deg, #e0f2fe, #7dd3fc)', recipe: { sepia: 0.25, hueRotate: 175, saturate: 1.1, brightness: 1.05 } },
  { id: 'mint', name: 'Mint', swatch: 'linear-gradient(135deg, #d1fae5, #6ee7b7)', recipe: { sepia: 0.22, hueRotate: 105, saturate: 1.12, brightness: 1.06, contrast: 0.98 } },
  { id: 'cinema', name: 'Cinema', swatch: 'linear-gradient(135deg, #99f6e4, #0f766e)', recipe: { sepia: 0.12, contrast: 1.25, saturate: 1.15, hueRotate: -6, brightness: 0.98 } },
  { id: 'neon', name: 'Neon', swatch: 'linear-gradient(135deg, #f0abfc, #7e22ce)', recipe: { saturate: 1.65, hueRotate: 275, contrast: 1.15 } },
  { id: 'fade', name: 'Fade', swatch: 'linear-gradient(135deg, #f5f5f4, #e7e5e4)', recipe: { contrast: 0.85, brightness: 1.12, saturate: 0.75 } },
  { id: 'dream', name: 'Dreamy', swatch: 'linear-gradient(135deg, #fdf4ff, #f5d0fe)', recipe: { brightness: 1.12, contrast: 0.88, saturate: 1.25, blur: 0.6 } },
  { id: 'clarity', name: 'Clarity', swatch: 'linear-gradient(135deg, #fafaf9, #78716c)', recipe: { contrast: 1.16, saturate: 1.12, brightness: 1.03 } },
  { id: 'xray', name: 'X-ray', swatch: 'linear-gradient(135deg, #d4d4d8, #3f3f46)', recipe: { invert: 1, grayscale: 1 } },
]

/** Filter strength — 1 = the classic look, 0 = off, up to 1.3 for extra drama */
export const DEFAULT_FILTER_INTENSITY = 1
export const MIN_FILTER_INTENSITY = 0
export const MAX_FILTER_INTENSITY = 1.3

/** The localStorage key remembering the last used filter strength */
export const FILTER_INTENSITY_STORAGE_KEY = 'booth-filter-intensity'

/** The localStorage key remembering the last used filter */
export const FILTER_STORAGE_KEY = 'booth-filter-id'

const round = (value: number, digits = 3) => Number(value.toFixed(digits))

/** Build the CSS filter string for a filter id at a given intensity (0..1.3) */
export function filterCss(id: string, intensity = 1): string {
  const def = FILTERS.find((f) => f.id === id)
  if (!def || def.id === 'original') return 'none'
  const t = Math.min(MAX_FILTER_INTENSITY, Math.max(MIN_FILTER_INTENSITY, intensity))
  if (t <= 0) return 'none'
  const r = def.recipe
  const parts: string[] = []
  if (r.grayscale) parts.push(`grayscale(${round(Math.min(1, r.grayscale * t))})`)
  if (r.sepia) parts.push(`sepia(${round(Math.min(1, r.sepia * t))})`)
  if (r.saturate) parts.push(`saturate(${round(1 + (r.saturate - 1) * t)})`)
  if (r.contrast) parts.push(`contrast(${round(1 + (r.contrast - 1) * t)})`)
  if (r.brightness) parts.push(`brightness(${round(1 + (r.brightness - 1) * t)})`)
  if (r.hueRotate) parts.push(`hue-rotate(${round(r.hueRotate * t, 1)}deg)`)
  if (r.blur) parts.push(`blur(${round(r.blur * t, 2)}px)`)
  if (r.invert) parts.push(`invert(${round(Math.min(1, r.invert * t))})`)
  return parts.length > 0 ? parts.join(' ') : 'none'
}

/** Pick a random non-original filter id (the shuffle button) */
export function randomFilterId(current: string): string {
  const pool = FILTERS.filter((f) => f.id !== 'original' && f.id !== current)
  return pool[Math.floor(Math.random() * pool.length)]!.id
}

/* ---------- pose prompts ---------- */

/** Prompt shown before each shot — cycles when a layout needs more than 12 */
export const POSE_PROMPTS = [
  'Say "I miss you"',
  'Make a silly face',
  'Blow a kiss',
  'Heart hands',
  'Fake a big laugh',
  'Act surprised',
  'Peek through your fingers',
  'Your softest smile',
  'Wink at the camera',
  'Pretend you just woke up',
  'Do your signature pose',
  'Blow them away',
]

export function posePromptFor(index: number): string {
  return POSE_PROMPTS[index % POSE_PROMPTS.length]!
}

export const DEFAULT_CAPTION_COUPLE = 'miles apart, one booth'
export const DEFAULT_CAPTION_SOLO = 'solo but loved'

/** The localStorage key remembering the last used wait between shots */
export const GAP_STORAGE_KEY = 'booth-gap-seconds'

/** The localStorage key marking a booth code as "created on this device" */
export function passMarkerKey(code: string): string {
  return `booth-pass-${code}`
}

export interface CoupleSide {
  name: string
  photos: string[]
}

export interface CoupleData {
  a: CoupleSide
  b: CoupleSide
}

/* ---------- card designs (strip frames) ---------- */

/** The strip styles you can pick after the photos are taken */
export type CardDesignId =
  | 'classic'
  | 'loveletter'
  | 'midnight'
  | 'polaroid'
  | 'retro'
  | 'mint'
  | 'lavender'
  | 'neon'
  | 'kraft'
  | 'onyx'
  | 'confetti'
  | 'peach'

export interface CardDesignDef {
  id: CardDesignId
  name: string
  /** short hint shown in the picker */
  hint: string
  /** swatch colors used to draw the tiny strip preview in the picker */
  swatch: {
    paper: string
    photo: string
    accent: string
    /** edge decoration color (sprocket holes / dots) — null hides the dots */
    edge: string | null
  }
}

export const CARD_DESIGNS: CardDesignDef[] = [
  {
    id: 'classic',
    name: 'Classic',
    hint: 'White film strip with sprocket holes',
    swatch: { paper: '#ffffff', photo: '#e7e5e4', accent: '#e11d48', edge: '#f1e7e4' },
  },
  {
    id: 'loveletter',
    name: 'Love letter',
    hint: 'Blush paper with a heart trim',
    swatch: { paper: '#fff1f2', photo: '#fecdd3', accent: '#e11d48', edge: null },
  },
  {
    id: 'midnight',
    name: 'Midnight',
    hint: 'After-dark film for late-night poses',
    swatch: { paper: '#211d33', photo: '#4c4763', accent: '#fb7185', edge: '#3a3450' },
  },
  {
    id: 'polaroid',
    name: 'Polaroid',
    hint: 'Cream paper with matted frames',
    swatch: { paper: '#fbf3e2', photo: '#d6d3d1', accent: '#b45309', edge: null },
  },
  {
    id: 'retro',
    name: 'Retro',
    hint: 'Seventies film in warm tones',
    swatch: { paper: '#f8eed8', photo: '#dcc9a7', accent: '#c2410c', edge: '#e7c8a1' },
  },
  {
    id: 'mint',
    name: 'Mint',
    hint: 'Fresh mint paper with polka dots',
    swatch: { paper: '#ecfdf5', photo: '#a7f3d0', accent: '#059669', edge: '#6ee7b7' },
  },
  {
    id: 'lavender',
    name: 'Lavender',
    hint: 'Soft violet paper with heart trim',
    swatch: { paper: '#f5f3ff', photo: '#ddd6fe', accent: '#7c3aed', edge: '#c4b5fd' },
  },
  {
    id: 'neon',
    name: 'Neon night',
    hint: 'Dark purple film with sparkly stars',
    swatch: { paper: '#1a0b26', photo: '#3b1c50', accent: '#f472b6', edge: '#a78bfa' },
  },
  {
    id: 'kraft',
    name: 'Kraft',
    hint: 'Craft paper with stitched edges',
    swatch: { paper: '#e5cfa8', photo: '#d6b98c', accent: '#7c4a21', edge: '#b08d5c' },
  },
  {
    id: 'onyx',
    name: 'Onyx',
    hint: 'Matte black minimalism',
    swatch: { paper: '#131313', photo: '#3f3f46', accent: '#fafafa', edge: '#404040' },
  },
  {
    id: 'confetti',
    name: 'Confetti',
    hint: 'Party paper with rainbow sprinkles',
    swatch: { paper: '#fffbeb', photo: '#e7e5e4', accent: '#db2777', edge: '#f472b6' },
  },
  {
    id: 'peach',
    name: 'Peach',
    hint: 'Warm peach paper with heart trim',
    swatch: { paper: '#fff1e6', photo: '#ffd9c0', accent: '#ea580c', edge: '#fdba74' },
  },
]

export const DEFAULT_CARD_DESIGN: CardDesignId = 'classic'

export function isCardDesignId(value: string): value is CardDesignId {
  return CARD_DESIGNS.some((design) => design.id === value)
}

/** The localStorage key remembering the last chosen card design */
export const CARD_DESIGN_STORAGE_KEY = 'booth-card-design'

/* ---------- photo spacing (couple strips) ---------- */

/** Space between your photo column and your partner's, on the finished strip */
export type SpacingId = 'snug' | 'classic' | 'roomy' | 'apart'

export interface SpacingDef {
  id: SpacingId
  name: string
  /** horizontal gap between the two photo columns, in strip px (strip is 520 wide) */
  gap: number
  hint: string
}

export const PHOTO_SPACINGS: SpacingDef[] = [
  { id: 'snug', name: 'Snug', gap: 4, hint: 'Your photos almost touch' },
  { id: 'classic', name: 'Classic', gap: 12, hint: 'The traditional film look' },
  { id: 'roomy', name: 'Roomy', gap: 26, hint: 'A little breathing room' },
  { id: 'apart', name: 'Long distance', gap: 46, hint: 'A little space — like the miles' },
]

export const DEFAULT_SPACING: SpacingId = 'classic'

export function isSpacingId(value: string): value is SpacingId {
  return PHOTO_SPACINGS.some((spacing) => spacing.id === value)
}

/** The column gap in strip px for a spacing id (falls back to Classic). */
export function spacingGap(id: SpacingId): number {
  return PHOTO_SPACINGS.find((spacing) => spacing.id === id)?.gap ?? 12
}

/** The localStorage key remembering the last chosen spacing */
export const SPACING_STORAGE_KEY = 'booth-photo-spacing'
