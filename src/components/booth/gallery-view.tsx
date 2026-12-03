'use client'

import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, Download, Heart, Loader2, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

interface StripRow {
  id: string
  roomCode: string
  mode: 'couple' | 'solo'
  nameA: string
  nameB: string | null
  caption: string | null
  /** authenticated photo URL, legacy inline value, or null once expired */
  image: string | null
  createdAt: string
}

interface GalleryViewProps {
  onBack: () => void
}

export function GalleryView({ onBack }: GalleryViewProps) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [strips, setStrips] = useState<StripRow[]>([])

  const load = useCallback(async () => {
    setLoading(true)
    setError(false)
    try {
      const response = await fetch('/api/strips', { cache: 'no-store' })
      if (!response.ok) throw new Error('failed')
      const data = (await response.json()) as { strips: StripRow[] }
      setStrips(data.strips ?? [])
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="py-8">
      <div className="flex items-center justify-between">
        <Button
          variant="ghost"
          size="sm"
          onClick={onBack}
          className="gap-1 px-2 text-stone-500 hover:bg-rose-50 hover:text-rose-700"
        >
          <ChevronLeft className="size-4" aria-hidden />
          Home
        </Button>
        <h2 className="font-display text-xl font-bold text-stone-900">Our gallery</h2>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => void load()}
          disabled={loading}
          aria-label="Refresh gallery"
          className="text-stone-500 hover:bg-rose-50 hover:text-rose-700"
        >
          <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} aria-hidden />
        </Button>
      </div>

      {loading ? (
        <div className="mt-8 flex justify-center">
          <Loader2 className="size-8 animate-spin text-rose-400" aria-hidden />
        </div>
      ) : error ? (
        <div className="mt-10 rounded-2xl border border-rose-100 bg-white p-10 text-center">
          <p className="text-sm text-stone-600">Could not load the gallery right now.</p>
          <Button onClick={() => void load()} variant="outline" className="mt-4 border-rose-200 text-rose-700">
            Try again
          </Button>
        </div>
      ) : strips.length === 0 ? (
        <div className="mt-10 flex flex-col items-center rounded-2xl border border-dashed border-rose-200 bg-white/60 px-6 py-16 text-center">
          <Heart className="size-10 text-rose-300" aria-hidden />
          <p className="font-display mt-3 text-lg font-semibold text-stone-800">No strips yet</p>
          <p className="mt-1 max-w-xs text-sm text-stone-500">
            Take your first session and save the strip — every memory lands here.
          </p>
          <Button onClick={onBack} className="mt-5 bg-rose-600 hover:bg-rose-700">
            Make a memory
          </Button>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {strips.map((strip) => (
            <figure
              key={strip.id}
              className="flex flex-col overflow-hidden rounded-2xl border border-rose-100 bg-white p-3 shadow-sm transition-shadow hover:shadow-lg hover:shadow-rose-100"
            >
              <div className="flex justify-center">
                {strip.image ? (
                  <img
                    src={strip.image}
                    alt={`Photobooth strip of ${strip.nameA}${strip.nameB ? ` and ${strip.nameB}` : ''}`}
                    loading="lazy"
                    className="max-h-[430px] rounded-lg object-contain"
                  />
                ) : (
                  <div className="flex aspect-[520/1600] w-40 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-stone-200 bg-stone-50 text-center">
                    <Heart className="size-6 text-stone-300" aria-hidden />
                    <p className="px-3 text-[11px] leading-snug text-stone-400">
                      This strip&apos;s photo has expired
                    </p>
                  </div>
                )}
              </div>
              <figcaption className="mt-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-semibold text-stone-800">
                    {strip.nameA}
                    {strip.nameB ? ` & ${strip.nameB}` : ''}
                  </p>
                  <Badge
                    variant="outline"
                    className={`shrink-0 rounded-full text-[10px] uppercase tracking-wide ${
                      strip.mode === 'couple'
                        ? 'border-rose-200 bg-rose-50 text-rose-600'
                        : 'border-stone-200 bg-stone-50 text-stone-500'
                    }`}
                  >
                    {strip.mode}
                  </Badge>
                </div>
                {strip.caption && (
                  <p className="mt-0.5 truncate text-xs italic text-stone-500">&ldquo;{strip.caption}&rdquo;</p>
                )}
                <div className="mt-1 flex items-center justify-between">
                  <p className="text-xs text-stone-400">
                    {new Date(strip.createdAt).toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}{' '}
                    · booth {strip.roomCode}
                  </p>
                  <a
                    href={strip.image ? `${strip.image}?download=1` : undefined}
                    aria-hidden={!strip.image}
                    aria-disabled={!strip.image}
                    tabIndex={strip.image ? 0 : -1}
                    onClick={(event) => !strip.image && event.preventDefault()}
                    aria-label="Download this strip"
                    className={`flex size-8 items-center justify-center rounded-lg transition-colors ${
                      strip.image
                        ? 'text-stone-400 hover:bg-rose-50 hover:text-rose-600'
                        : 'pointer-events-none text-stone-200'
                    }`}
                  >
                    <Download className="size-4" aria-hidden />
                  </a>
                </div>
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </div>
  )
}
