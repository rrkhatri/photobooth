'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Download, Heart, Loader2, RefreshCw, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { renderStrip, stripToJpeg, stripToPng, downloadDataUrl } from './strip'
import {
  CARD_DESIGNS,
  CARD_DESIGN_STORAGE_KEY,
  DEFAULT_CARD_DESIGN,
  isCardDesignId,
  type CardDesignId,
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
}

interface ResultViewProps {
  ctx: StripContext
  onNewRound?: () => void
  onExit: () => void
}

export function ResultView({ ctx, onNewRound, onExit }: ResultViewProps) {
  const [caption, setCaption] = useState(ctx.caption)
  const [designId, setDesignId] = useState<CardDesignId>(() => {
    try {
      const stored = localStorage.getItem(CARD_DESIGN_STORAGE_KEY)
      if (stored && isCardDesignId(stored)) return stored
    } catch {
      /* ignore */
    }
    return DEFAULT_CARD_DESIGN
  })
  const [stripUrl, setStripUrl] = useState<string | null>(null)
  const [rendering, setRendering] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const renderTokenRef = useRef(0)
  const lastDesignRef = useRef<CardDesignId>(designId)

  /* pick a card design — re-renders the strip live, remembered for next time */
  const selectDesign = (id: CardDesignId) => {
    if (id === designId) return
    setDesignId(id)
    setSaved(false)
    try {
      localStorage.setItem(CARD_DESIGN_STORAGE_KEY, id)
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    const token = ++renderTokenRef.current
    let alive = true
    // design switches feel instant; caption typing keeps its debounce
    const designChanged = designId !== lastDesignRef.current
    lastDesignRef.current = designId
    const timer = setTimeout(
      () => {
        void (async () => {
          try {
            const canvas = await renderStrip({ ...ctx, caption, design: designId })
            if (!alive || token !== renderTokenRef.current) return
            canvasRef.current = canvas
            setStripUrl(stripToPng(canvas))
          } finally {
            if (alive && token === renderTokenRef.current) setRendering(false)
          }
        })()
      },
      designChanged ? 40 : caption === ctx.caption ? 50 : 350,
    )
    return () => {
      alive = false
      clearTimeout(timer)
    }

  }, [caption, ctx, designId])

  useEffect(() => {
    if (caption !== ctx.caption) setSaved(false)
  }, [caption, ctx.caption])

  const safeRoom = ctx.roomCode || 'booth'
  const fileName = `booth-${safeRoom}-${ctx.date.toISOString().slice(0, 10)}-${designId}.png`

  const handleDownload = () => {
    if (stripUrl) downloadDataUrl(stripUrl, fileName)
  }

  const handleSave = async () => {
    const canvas = canvasRef.current
    if (!canvas || saving) return
    setSaving(true)
    try {
      const response = await fetch('/api/strips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomCode: safeRoom,
          mode: ctx.mode,
          nameA: ctx.nameA || 'Me',
          nameB: ctx.mode === 'couple' ? ctx.nameB : null,
          caption,
          image: stripToJpeg(canvas),
        }),
      })
      if (!response.ok) throw new Error(`save failed: ${response.status}`)
      setSaved(true)
    } catch {
      setSaved(false)
    } finally {
      setSaving(false)
    }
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
          <div className="flex aspect-square w-64 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-600">
            Something went wrong — try again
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
          <Button
            onClick={() => void handleSave()}
            disabled={!canvasRef.current || saving || saved}
            className={`w-full justify-center gap-2 ${
              saved ? 'bg-emerald-600 hover:bg-emerald-600' : 'bg-rose-600 hover:bg-rose-700'
            }`}
          >
            {saving ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden /> Saving…
              </>
            ) : saved ? (
              <>
                <Check className="size-4" aria-hidden /> Saved to your gallery
              </>
            ) : (
              <>
                <Heart className="size-4" aria-hidden /> Save to our gallery
              </>
            )}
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
