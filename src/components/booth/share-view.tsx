'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Check, ChevronLeft, Copy, Heart, Link2, Share2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { type PassSession } from './types'

interface ShareViewProps {
  code: string
  /** heading line under the success pill */
  heading?: string
  onSessionComplete: (data: PassSession) => void
  /** shown when both partners might share one device */
  onContinueAsPartner?: () => void
  onExit: () => void
}

/**
 * Shown after one side of a "pass the booth" session is saved: the share link
 * to send over, and a quiet poll that notices the moment the partner finishes
 * so the finished strip can develop.
 */
export function ShareView({
  code,
  heading,
  onSessionComplete,
  onContinueAsPartner,
  onExit,
}: ShareViewProps) {
  /* link + Web Share support are resolved after mount — reading window/navigator
     during render makes server HTML and client HTML disagree (hydration mismatch) */
  const [link, setLink] = useState('')
  const [copiedCode, setCopiedCode] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [canShare, setCanShare] = useState(false)
  const completeRef = useRef(false)
  const onSessionCompleteRef = useRef(onSessionComplete)
  useEffect(() => {
    onSessionCompleteRef.current = onSessionComplete
  }, [onSessionComplete])

  useEffect(() => {
    setLink(`${window.location.origin}/booth/${code}`)
  }, [code])

  useEffect(() => {
    setCanShare(typeof navigator.share === 'function')
  }, [])

  /* poll for the partner's part — the strip develops the second they finish */
  useEffect(() => {
    let cancelled = false

    const check = async () => {
      try {
        const response = await fetch(`/api/sessions/${code}`, { cache: 'no-store' })
        if (!response.ok) return
        const data = (await response.json()) as PassSession
        const finished = data?.status === 'complete' || data?.status === 'expired'
        if (!cancelled && finished && !completeRef.current) {
          completeRef.current = true
          onSessionCompleteRef.current(data)
        }
      } catch {
        /* transient hiccup — the next tick will try again */
      }
    }

    void check()
    const interval = setInterval(() => void check(), 4000)
    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [code])

  const copy = useCallback(async (text: string, mark: (value: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(text)
      mark(true)
      setTimeout(() => mark(false), 2000)
    } catch {
      mark(false)
    }
  }, [])

  const share = useCallback(async () => {
    try {
      await navigator.share({
        title: 'Booth for Two',
        text: 'Our photobooth is waiting for your poses — match my vibe!',
        url: link,
      })
    } catch {
      /* user dismissed the share sheet — nothing to do */
    }
  }, [link])

  return (
    <div className="mx-auto flex max-w-xl flex-col items-center py-8 text-center sm:py-12">
      <div className="flex items-center gap-2 rounded-full border border-rose-100 bg-white px-4 py-1.5 text-sm font-medium text-emerald-700 shadow-sm">
        <span className="flex size-2">
          <span className="relative inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60" />
          <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
        </span>
        Your poses are saved
      </div>

      <h1 className="font-display mt-5 text-3xl font-bold tracking-tight text-stone-900 sm:text-4xl">
        {heading ?? 'Now send the booth to your person'}
      </h1>
      <p className="mt-3 max-w-md text-sm text-stone-600 sm:text-base">
        They open the link whenever they like — no need to be online at the same
        time. Your strip develops the moment both of you have posed.
      </p>

      {/* code */}
      <p className="mt-8 text-sm font-medium uppercase tracking-widest text-rose-500">
        Booth code
      </p>
      <div className="mt-2 flex items-center gap-3">
        <span className="font-display text-4xl font-bold tracking-[0.3em] text-stone-900 sm:text-5xl">
          {code}
        </span>
        <Button
          variant="outline"
          size="icon"
          onClick={() => void copy(code, setCopiedCode)}
          aria-label="Copy booth code"
          className="size-10 rounded-xl border-rose-200 text-rose-600 hover:bg-rose-50"
        >
          {copiedCode ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        </Button>
      </div>

      {/* link */}
      <div className="mt-6 w-full max-w-md rounded-2xl border border-rose-100 bg-white p-3 shadow-sm">
        <div className="flex items-center gap-2">
          <Link2 className="ml-1.5 size-4 shrink-0 text-rose-400" aria-hidden />
          <input
            readOnly
            value={link}
            onFocus={(event) => event.target.select()}
            aria-label="Booth link"
            className="w-full min-w-0 rounded-lg bg-stone-50 px-2 py-2 text-sm text-stone-600 outline-none"
          />
        </div>
        <div className="mt-2 flex gap-2">
          <Button
            onClick={() => void copy(link, setCopiedLink)}
            className="flex-1 bg-rose-600 hover:bg-rose-700"
          >
            {copiedLink ? (
              <>
                <Check className="size-4" aria-hidden /> Link copied
              </>
            ) : (
              <>
                <Copy className="size-4" aria-hidden /> Copy link
              </>
            )}
          </Button>
          {canShare && (
            <Button
              variant="outline"
              onClick={() => void share()}
              className="border-rose-200 text-rose-700 hover:bg-rose-50"
            >
              <Share2 className="size-4" aria-hidden />
              Send
            </Button>
          )}
        </div>
      </div>

      {/* waiting pulse */}
      <div className="relative mt-10 flex size-16 items-center justify-center">
        <motion.span
          className="absolute inset-0 rounded-full bg-rose-200/60"
          animate={{ scale: [1, 1.5], opacity: [0.7, 0] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
        />
        <motion.div animate={{ scale: [1, 1.15, 1] }} transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}>
          <Heart className="size-8 fill-rose-500 text-rose-500" aria-hidden />
        </motion.div>
      </div>
      <p className="font-display mt-4 text-lg font-semibold text-stone-800">
        Waiting for their poses…
      </p>
      <p className="mt-1 text-sm text-stone-500">
        Leave this page open — it notices on its own. Or come back any time via
        the same link.
      </p>

      {onContinueAsPartner && (
        <button
          type="button"
          onClick={onContinueAsPartner}
          className="mt-8 text-sm font-medium text-rose-600 underline-offset-4 hover:underline"
        >
          We&apos;re on this device — take their part now
        </button>
      )}

      <Button
        variant="ghost"
        onClick={onExit}
        className="mt-8 text-stone-500 hover:bg-rose-50 hover:text-rose-700"
      >
        <ChevronLeft className="size-4" aria-hidden />
        Back to home
      </Button>
    </div>
  )
}
