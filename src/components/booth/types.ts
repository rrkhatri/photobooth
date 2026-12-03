export type BoothMode = 'solo' | 'couple'

export type View = 'home' | 'waiting' | 'booth' | 'result' | 'gallery'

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
