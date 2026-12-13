'use client'

import { Crop } from 'lucide-react'
import { PHOTO_SHAPES, type PhotoShapeId } from './types'

interface ShapeControlProps {
  /** the shape every photo in this strip is captured in */
  value: PhotoShapeId
  onChange: (value: PhotoShapeId) => void
  disabled?: boolean
  /** when set, the shape is fixed (e.g. the creator already picked it) */
  locked?: boolean
  /** short helper line under the picker */
  hint?: string
}

/** Tiny rectangle drawn in the shape's own proportion. */
function ShapeGlyph({ ratioCss, active }: { ratioCss: string; active: boolean }) {
  return (
    <span
      className={`rounded-[3px] ${active ? 'bg-rose-600' : 'bg-stone-400'}`}
      style={{ aspectRatio: ratioCss, height: '18px' }}
      aria-hidden
    />
  )
}

/**
 * Segmented control for the shape of every photo in the strip: portrait
 * (3:4), landscape (4:3) or square (1:1). Whoever configures the session
 * picks once — the other side's photos are taken in the same shape, so they
 * never see a picker of their own (locked shows the shape as a chip).
 */
export function ShapeControl({ value, onChange, disabled, locked, hint }: ShapeControlProps) {
  const activeShape = PHOTO_SHAPES.find((shape) => shape.id === value)
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-sm font-medium text-stone-700">
          <Crop className="size-4 text-rose-500" aria-hidden />
          Photo shape
        </span>
        {locked ? (
          <span className="rounded-full bg-rose-50 px-3 py-1 text-sm font-semibold text-rose-700">
            {activeShape?.name ?? value}
          </span>
        ) : (
          <div
            role="radiogroup"
            aria-label="Photo shape"
            className="flex items-center gap-1 rounded-xl border border-stone-200 bg-white p-1"
          >
            {PHOTO_SHAPES.map((shape) => {
              const active = value === shape.id
              return (
                <button
                  key={shape.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={shape.name}
                  title={shape.hint}
                  disabled={disabled}
                  onClick={() => onChange(shape.id)}
                  className={`flex min-w-[4.5rem] flex-col items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    active ? 'bg-rose-600 text-white shadow-sm' : 'text-stone-500 hover:text-rose-600'
                  }`}
                >
                  <ShapeGlyph ratioCss={shape.ratioCss} active={active} />
                  <span className="text-xs font-semibold leading-none">{shape.name}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>
      <p className="mt-1.5 text-xs text-stone-400">{hint ?? 'Portrait, landscape or square — every photo in this strip takes the shape.'}</p>
    </div>
  )
}
