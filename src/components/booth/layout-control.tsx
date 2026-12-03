'use client'

import { LayoutGrid } from 'lucide-react'
import { LAYOUT_OPTIONS, type LayoutOption } from './types'

interface LayoutControlProps {
  /** photos per strip */
  value: LayoutOption
  onChange: (value: LayoutOption) => void
  disabled?: boolean
  /** when set, the layout is fixed (e.g. the creator already picked it) */
  locked?: boolean
  /** short helper line under the picker */
  hint?: string
}

/** Tiny vertical strip icon showing how many photos the layout holds. */
function LayoutGlyph({ count, active }: { count: number; active: boolean }) {
  return (
    <span className="flex w-5 flex-col gap-[2px]" aria-hidden>
      {Array.from({ length: count }).map((_, index) => (
        <span
          key={index}
          className={`h-[3px] w-full rounded-[1px] ${
            active ? 'bg-rose-600' : 'bg-stone-400'
          }`}
        />
      ))}
    </span>
  )
}

/**
 * Segmented control for how many photos the strip holds: 2, 4, 6 or 8.
 * Defaults to 4 (the classic strip) and can be changed any time before
 * the session starts.
 */
export function LayoutControl({ value, onChange, disabled, locked, hint }: LayoutControlProps) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-sm font-medium text-stone-700">
          <LayoutGrid className="size-4 text-rose-500" aria-hidden />
          Photos per strip
        </span>
        {locked ? (
          <span className="rounded-full bg-rose-50 px-3 py-1 font-display text-sm font-bold tabular-nums text-rose-700">
            {value}
          </span>
        ) : (
          <div
            role="radiogroup"
            aria-label="Photos per strip"
            className="flex items-center gap-1 rounded-xl border border-stone-200 bg-white p-1"
          >
            {LAYOUT_OPTIONS.map((option) => {
              const active = value === option
              return (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={`${option} photos`}
                  disabled={disabled}
                  onClick={() => onChange(option)}
                  className={`flex min-w-9 flex-col items-center justify-center gap-1 rounded-lg px-2 py-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    active ? 'bg-rose-600 text-white shadow-sm' : 'text-stone-500 hover:text-rose-600'
                  }`}
                >
                  <LayoutGlyph count={option} active={active} />
                  <span className="text-xs font-bold tabular-nums leading-none">{option}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>
      <p className="mt-1.5 text-xs text-stone-400">
        {hint ??
          (locked
            ? `This strip takes ${value} ${value === 1 ? 'photo' : 'photos'} — the same layout your partner picked.`
            : 'How many poses the strip holds — 2, 4, 6 or 8. Default 4.')}
      </p>
    </div>
  )
}
