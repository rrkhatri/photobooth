'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Download, Heart, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { renderStrip, stripToJpeg, stripToPng, downloadDataUrl } from './strip'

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
  const [stripUrl, setStripUrl] = useState<string | null>(null)
  const [rendering, setRendering] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const renderTokenRef = useRef(0)

  useEffect(() => {
    const token = ++renderTokenRef.current
    let alive = true
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const canvas = await renderStrip({ ...ctx, caption })
          if (!alive || token !== renderTokenRef.current) return
          canvasRef.current = canvas
          setStripUrl(stripToPng(canvas))
        } finally {
          if (alive && token === renderTokenRef.current) setRendering(false)
        }
      })()
    }, caption === ctx.caption ? 50 : 350)
    return () => {
      alive = false
      clearTimeout(timer)
    }
     
  }, [caption, ctx])

  useEffect(() => {
    if (caption !== ctx.caption) setSaved(false)
  }, [caption, ctx.caption])

  const safeRoom = ctx.roomCode || 'booth'
  const fileName = `booth-${safeRoom}-${ctx.date.toISOString().slice(0, 10)}.png`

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
          Both of you see the exact same strip — it prints with the same caption on each phone.
        </p>
      </div>
    </div>
  )
}
