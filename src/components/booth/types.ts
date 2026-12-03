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

/* ---------- "pass the booth" sessions ---------- */

export interface PassSessionAwaiting {
  status: 'awaiting-partner'
  code: string
  nameA: string
  gapSeconds: number
  createdAt: string
}

export interface PassSessionComplete {
  status: 'complete'
  code: string
  nameA: string
  nameB: string | null
  gapSeconds: number
  photosA: string[]
  photosB: string[]
  createdAt: string
  completedAt: string
}

export type PassSession = PassSessionAwaiting | PassSessionComplete

export interface FilterDef {
  id: string
  name: string
  css: string
}

/** Live camera filters — identical CSS is applied via ctx.filter when capturing */
export const FILTERS: FilterDef[] = [
  { id: 'original', name: 'Original', css: 'none' },
  { id: 'noir', name: 'Noir', css: 'grayscale(1) contrast(1.18) brightness(1.05)' },
  { id: 'vintage', name: 'Vintage', css: 'sepia(0.55) contrast(1.05) saturate(1.2) brightness(1.02)' },
  { id: 'blush', name: 'Blush', css: 'saturate(1.25) hue-rotate(-12deg) brightness(1.08) contrast(0.95)' },
  { id: 'golden', name: 'Golden hour', css: 'sepia(0.35) saturate(1.5) brightness(1.06) contrast(1.02)' },
  { id: 'dream', name: 'Dreamy', css: 'brightness(1.12) contrast(0.88) saturate(1.25) blur(0.6px)' },
]

/** Pose prompt shown before each shot */
export const POSE_PROMPTS = [
  'Say "I miss you"',
  'Make a silly face',
  'Blow a kiss',
  'Heart hands',
]

export const SHOT_COUNT = 4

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

export function filterCss(id: string): string {
  return FILTERS.find((f) => f.id === id)?.css ?? 'none'
}

/* ---------- card designs ---------- */

/** The strip styles you can pick after the photos are taken */
export type CardDesignId = 'classic' | 'loveletter' | 'midnight' | 'polaroid' | 'retro'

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
]

export const DEFAULT_CARD_DESIGN: CardDesignId = 'classic'

export function isCardDesignId(value: string): value is CardDesignId {
  return CARD_DESIGNS.some((design) => design.id === value)
}

/** The localStorage key remembering the last chosen card design */
export const CARD_DESIGN_STORAGE_KEY = 'booth-card-design'
