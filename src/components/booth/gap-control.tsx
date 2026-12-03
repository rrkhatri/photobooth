'use client'

import { Minus, Plus, Timer } from 'lucide-react'
import { DEFAULT_GAP_SECONDS, MAX_GAP_SECONDS, MIN_GAP_SECONDS } from './types'

interface GapControlProps {
  /** seconds between shots */
  gap: number
  onChange: (value: number) => void
  disabled?: boolean
  /** short helper line under the stepper */
  hint?: string
}

/**
 * Stepper that configures how many seconds to wait between each of the four
 * shots. Default 5 seconds, set before the capturing starts.
 */
export function GapControl({ gap, onChange, disabled, hint }: GapControlProps) {
  const step = (delta: number) => {
    if (disabled) return
    onChange(Math.min(MAX_GAP_SECONDS, Math.max(MIN_GAP_SECONDS, gap + delta)))
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-sm font-medium text-stone-700">
          <Timer className="size-4 text-rose-500" aria-hidden />
          Time between shots
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => step(-1)}
            disabled={disabled || gap <= MIN_GAP_SECONDS}
            aria-label="One second less between shots"
            aria-disabled={disabled || gap <= MIN_GAP_SECONDS}
            className="flex size-9 items-center justify-center rounded-xl border border-stone-200 bg-white text-stone-600 transition-colors hover:border-rose-300 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Minus className="size-4" aria-hidden />
          </button>
          <span
            className="w-20 text-center font-display text-lg font-bold tabular-nums text-stone-900"
            aria-live="polite"
          >
            {gap}s
          </span>
          <button
            type="button"
            onClick={() => step(1)}
            disabled={disabled || gap >= MAX_GAP_SECONDS}
            aria-label="One second more between shots"
            aria-disabled={disabled || gap >= MAX_GAP_SECONDS}
            className="flex size-9 items-center justify-center rounded-xl border border-stone-200 bg-white text-stone-600 transition-colors hover:border-rose-300 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Plus className="size-4" aria-hidden />
          </button>
        </div>
      </div>
      <p className="mt-1.5 text-xs text-stone-400">
        {hint ?? `A countdown before each shot — the booth waits ${gap} ${
          gap === 1 ? 'second' : 'seconds'
        } between poses. Default ${DEFAULT_GAP_SECONDS}s.`}
      </p>
    </div>
  )
}
