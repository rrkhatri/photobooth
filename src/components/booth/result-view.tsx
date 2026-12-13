'use client'

import { useEffect, useRef, useState } from 'react'
import { Download, Heart, Loader2, RefreshCw, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PhotoLoadError, renderStrip, stripToPng, downloadDataUrl } from './strip'
import {
  CARD_DESIGNS,
  CARD_DESIGN_STORAGE_KEY,
  DEFAULT_CARD_DESIGN,
  DEFAULT_SPACING,
  isCardDesignId,
  isSpacingId,
  PHOTO_SPACINGS,
  SPACING_STORAGE_KEY,
  type CardDesignId,
  type PhotoShapeId,
  type SpacingId,
} from './types'

/** Tiny CSS preview of one card design — a mini strip with the design's own paper. */
function DesignSwatch({ design, active }: { design: (typeof CARD_DESIGNS)[number]; active: boolean }) {
  return (
    <span
      className="relative flex w-10 flex-col gap-[3px] rounded-md border border-black/10 p-[3px] shadow-sm"
      style={{ background: design.swatch.paper }}
    >
      {design.swatch.edge && (
        <>
          <span className="absolute inset-y-[5px] left-[2px] flex flex-col justify-between">
            {[0, 1, 2, 3].map((dot) => (
              <span
                key={dot}
                className="size-[3px] rounded-[1px]"
                style={{ background: design.swatch.edge! }}
              />
            ))}
          </span>
          <span className="absolute inset-y-[5px] right-[2px] flex flex-col justify-between">
            {[0, 1, 2, 3].map((dot) => (
              <span
                key={dot}
                className="size-[3px] rounded-[1px]"
                style={{ background: design.swatch.edge! }}
              />
            ))}
          </span>
        </>
      )}
      {[0, 1, 2].map((block) => (
        <span
          key={block}
          className="mx-[6px] h-[13px] rounded-[2px]"
          style={{
            background: design.swatch.photo,
            boxShadow: active ? 'inset 0 0 0 1px rgba(0,0,0,0.06)' : undefined,
          }}
        />
      ))}
      <span
        className="mx-auto h-[3px] w-[22px] rounded-full"
        style={{ background: design.swatch.accent }}
      />
    </span>
  )
}

export interface StripContext {
  mode: 'solo' | 'couple'
  nameA: string
  nameB: string | null
  photosA: string[]
  photosB: string[] | null
  caption: string
  date: Date
  roomCode: string
  /** the shape the photos were captured in — the renderer reads the real
      ratio off the photos themselves; this is the fallback for edge cases */
  photoShape?: PhotoShapeId | null
}

interface ResultViewProps {
  ctx: StripContext
  onNewRound?: () => void
  onExit: () => void
}

export function ResultView({ ctx, onNewRound, onExit }: ResultViewProps) {
  const [caption, setCaption] = useState(ctx.caption)
  const [designId, setDesignId] = useState<CardDesignId>(DEFAULT_CARD_DESIGN)
  const [spacingId, setSpacingId] = useState<SpacingId>(DEFAULT_SPACING)
  const [stripUrl, setStripUrl] = useState<string | null>(null)
  const [rendering, setRendering] = useState(true)
  const [renderError, setRenderError] = useState<Error | null>(null)
  const [retryToken, setRetryToken] = useState(0)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const renderTokenRef = useRef(0)
  const lastDesignRef = useRef<CardDesignId>(designId)
  const lastSpacingRef = useRef<SpacingId>(spacingId)

  /* restore the last chosen card design after mount — reading localStorage
     during render would make server and client HTML disagree */
  useEffect(() => {
    try {
      const stored = localStorage.getItem(CARD_DESIGN_STORAGE_KEY)
      if (stored && isCardDesignId(stored)) setDesignId(stored)
      const storedSpacing = localStorage.getItem(SPACING_STORAGE_KEY)
      if (storedSpacing && isSpacingId(storedSpacing)) setSpacingId(storedSpacing)
    } catch {
      /* ignore */
    }
  }, [])

  /* pick a card design — re-renders the strip live, remembered for next time */
  const selectDesign = (id: CardDesignId) => {
    if (id === designId) return
    setDesignId(id)
    try {
      localStorage.setItem(CARD_DESIGN_STORAGE_KEY, id)
    } catch {
      /* ignore */
    }
  }

  /* pick the space between the two photo columns — re-renders live, remembered */
  const selectSpacing = (id: SpacingId) => {
    if (id === spacingId) return
    setSpacingId(id)
    try {
      localStorage.setItem(SPACING_STORAGE_KEY, id)
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    const token = ++renderTokenRef.current
    let alive = true
    // design + spacing switches feel instant; caption typing keeps its debounce
    const lookChanged =
      designId !== lastDesignRef.current || spacingId !== lastSpacingRef.current
    lastDesignRef.current = designId
    lastSpacingRef.current = spacingId
    const timer = setTimeout(
      () => {
        void (async () => {
          // a fresh run clears the previous failure — it may succeed this time
          setRenderError(null)
          if (!canvasRef.current) setRendering(true)
          try {
            const canvas = await renderStrip({ ...ctx, caption, design: designId, spacing: spacingId })
            if (!alive || token !== renderTokenRef.current) return
            canvasRef.current = canvas
            setStripUrl(stripToPng(canvas))
          } catch (error) {
            // photos can fail to load (expired / missing from storage /
            // network) — surface the reason instead of dying silently
            if (alive && token === renderTokenRef.current) {
              setRenderError(
                error instanceof Error ? error : new Error('The strip could not be rendered.'),
              )
            }
          } finally {
            if (alive && token === renderTokenRef.current) setRendering(false)
          }
        })()
      },
      lookChanged ? 40 : caption === ctx.caption ? 50 : 350,
    )
    return () => {
      alive = false
      clearTimeout(timer)
    }

  }, [caption, ctx, designId, spacingId, retryToken])

  const safeRoom = ctx.roomCode || 'booth'
  const isCoupleStrip = ctx.mode === 'couple' && !!ctx.photosB?.some(Boolean)
  const fileName = `booth-${safeRoom}-${ctx.date.toISOString().slice(0, 10)}-${designId}${
    isCoupleStrip ? `-${spacingId}` : ''
  }.png`

  const failureReason = renderError instanceof PhotoLoadError ? renderError.reason : null
  const failureHint =
    failureReason === 'expired'
      ? 'Photos are removed a while after both of you have seen the strip.'
      : failureReason === 'missing'
        ? 'The photos were uploaded, but their files are gone from the server storage. If this keeps happening, photo storage may not survive restarts on this deployment (see DEPLOYMENT.md).'
        : 'Check your connection — a hiccup is usually temporary.'

  const handleDownload = () => {
    if (stripUrl) downloadDataUrl(stripUrl, fileName)
  }

  const names =
    ctx.mode === 'couple' && ctx.nameB ? `${ctx.nameA} & ${ctx.nameB}` : ctx.nameA || 'You'

  return (
    <div className="grid items-start gap-8 py-8 lg:grid-cols-[minmax(0,1fr)_360px]">
      {/* strip */}
      <div className="flex justify-center">
        {rendering && !stripUrl ? (
          <div className="flex aspect-[520/1600] w-64 flex-col items-center justify-center gap-3 rounded-xl border border-rose-100 bg-white shadow-sm">
            <Loader2 className="size-8 animate-spin text-rose-400" aria-hidden />
            <p className="text-sm text-stone-500">Developing your strip…</p>
          </div>
        ) : stripUrl ? (
           
          <img
            src={stripUrl}
            alt="Your photobooth strip"
            className="max-h-[72vh] rounded-xl border border-rose-100 object-contain shadow-2xl shadow-rose-200/70"
          />
        ) : (
          <div className="flex aspect-[520/1600] w-64 flex-col items-center justify-center gap-4 rounded-xl border border-rose-200 bg-rose-50 px-5 text-center">
            <p className="text-sm font-medium text-rose-700">
              {renderError?.message ?? 'Something went wrong — try again'}
            </p>
            <p className="text-xs leading-relaxed text-rose-500">{failureHint}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setRetryToken((value) => value + 1)}
              className="gap-1.5 border-rose-300 text-rose-700 hover:bg-rose-100"
            >
              <RefreshCw className="size-3.5" aria-hidden />
              Try again
            </Button>
          </div>
        )}
      </div>

      {/* controls */}
      <div className="rounded-2xl border border-rose-100 bg-white p-6 shadow-lg shadow-rose-100/50">
        <div className="flex items-center gap-2">
          <span className="flex size-9 items-center justify-center rounded-xl bg-rose-100 text-rose-600">
            <Heart className="size-4 fill-rose-600" aria-hidden />
          </span>
          <div>
            <h2 className="font-display text-lg font-bold text-stone-900">
              {ctx.mode === 'couple' ? 'Your together-strip' : 'Your strip is ready'}
            </h2>
            <p className="text-sm text-stone-500">{names}</p>
          </div>
        </div>

        {renderError && stripUrl && (
          <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
            Couldn&apos;t re-render the strip — {renderError.message} Showing the last version.
          </p>
        )}

        <div className="mt-5 space-y-2">
          <Label>Card design</Label>
          <div
            role="radiogroup"
            aria-label="Card design"
            className="flex flex-wrap gap-2"
          >
            {CARD_DESIGNS.map((design) => {
              const active = designId === design.id
              return (
                <button
                  key={design.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  title={design.hint}
                  onClick={() => selectDesign(design.id)}
                  className={`flex shrink-0 flex-col items-center gap-1.5 rounded-xl border p-2.5 transition-all ${
                    active
                      ? 'border-rose-500 bg-rose-50 shadow-sm'
                      : 'border-stone-200 bg-white hover:border-rose-300 hover:bg-rose-50/40'
                  }`}
                >
                  <DesignSwatch design={design} active={active} />
                  <span
                    className={`text-[11px] font-medium leading-none ${
                      active ? 'text-rose-700' : 'text-stone-500'
                    }`}
                  >
                    {design.name}
                  </span>
                </button>
              )
            })}
          </div>
          <p className="flex items-center gap-1 text-xs text-stone-400">
            <Sparkles className="size-3 shrink-0" aria-hidden />
            Tap a design — the strip updates live, and your download saves it exactly as shown.
          </p>
        </div>

        {isCoupleStrip && (
          <div className="mt-5 space-y-2">
            <Label>Space between you two</Label>
            <div
              role="radiogroup"
              aria-label="Space between you two"
              className="flex flex-wrap gap-2"
            >
              {PHOTO_SPACINGS.map((spacing) => {
                const active = spacingId === spacing.id
                return (
                  <button
                    key={spacing.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    title={spacing.hint}
                    onClick={() => selectSpacing(spacing.id)}
                    className={`flex shrink-0 flex-col items-center gap-1.5 rounded-xl border p-2.5 transition-all ${
                      active
                        ? 'border-rose-500 bg-rose-50 shadow-sm'
                        : 'border-stone-200 bg-white hover:border-rose-300 hover:bg-rose-50/40'
                    }`}
                  >
                    <span className="flex h-9 w-12 items-center justify-center">
                      <span
                        className="h-7 w-3.5 rounded-[3px] bg-rose-300"
                        style={{ marginRight: `${2 + Math.round(spacing.gap * 0.2)}px` }}
                      />
                      <span className="h-7 w-3.5 rounded-[3px] bg-rose-300" />
                    </span>
                    <span
                      className={`text-[11px] font-medium leading-none ${
                        active ? 'text-rose-700' : 'text-stone-500'
                      }`}
                    >
                      {spacing.name}
                    </span>
                  </button>
                )
              })}
            </div>
            <p className="flex items-center gap-1 text-xs text-stone-400">
              <Sparkles className="size-3 shrink-0" aria-hidden />
              How much room sits between your photos and {ctx.nameB}&apos;s — saved exactly as shown.
            </p>
          </div>
        )}

        <div className="mt-5 space-y-2">
          <Label htmlFor="strip-caption">Strip caption</Label>
          <Input
            id="strip-caption"
            value={caption}
            maxLength={60}
            placeholder="miles apart, one booth"
            onChange={(event) => setCaption(event.target.value)}
          />
          <p className="text-xs text-stone-400">
            Printed at the bottom of the strip — on both of your copies.
          </p>
        </div>

        <div className="mt-6 space-y-2">
          <Button
            variant="outline"
            onClick={handleDownload}
            disabled={!stripUrl}
            className="w-full justify-center gap-2 border-rose-200 text-rose-700 hover:bg-rose-50"
          >
            <Download className="size-4" aria-hidden />
            Download strip
          </Button>
          {onNewRound && (
            <Button
              variant="secondary"
              onClick={onNewRound}
              className="w-full justify-center gap-2"
            >
              <RefreshCw className="size-4" aria-hidden />
              One more round together
            </Button>
          )}
          <Button variant="ghost" onClick={onExit} className="w-full text-stone-500">
            Back to home
          </Button>
        </div>

        <p className="mt-4 text-center text-xs text-stone-400">
          The caption and card design print exactly as you see them — pick your favorite on
          each copy.
        </p>
      </div>
    </div>
  )
}
