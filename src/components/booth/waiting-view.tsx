'use client'

import { useState } from 'react'
import { motion } from 'framer-motion'
import { Check, ChevronLeft, Copy, Heart, WifiOff } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface WaitingViewProps {
  code: string
  connected: boolean
  onExit: () => void
}

export function WaitingView({ code, connected, onExit }: WaitingViewProps) {
  const [copied, setCopied] = useState(false)

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="flex flex-col items-center py-10 sm:py-16">
      <div className="flex items-center gap-2 rounded-full border border-rose-100 bg-white px-4 py-1.5 text-sm text-stone-500 shadow-sm">
        <span className="relative flex size-2">
          <span
            className={`absolute inline-flex size-full animate-ping rounded-full opacity-60 ${
              connected ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
          />
          <span
            className={`relative inline-flex size-2 rounded-full ${
              connected ? 'bg-emerald-500' : 'bg-amber-500'
            }`}
          />
        </span>
        {connected ? 'Booth is open' : 'Reconnecting…'}
      </div>

      <p className="mt-6 text-sm font-medium uppercase tracking-widest text-rose-500">
        Your booth code
      </p>
      <div className="mt-3 flex items-center gap-4">
        <span className="font-display text-5xl font-bold tracking-[0.3em] text-stone-900 sm:text-6xl">
          {code}
        </span>
        <Button
          variant="outline"
          size="icon"
          onClick={() => void copyCode()}
          aria-label="Copy booth code"
          className="size-11 rounded-xl border-rose-200 text-rose-600 hover:bg-rose-50"
        >
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        </Button>
      </div>

      <div className="relative mt-10 flex size-20 items-center justify-center">
        <motion.span
          className="absolute inset-0 rounded-full bg-rose-200/60"
          animate={{ scale: [1, 1.5], opacity: [0.7, 0] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
        />
        <motion.div
          animate={{ scale: [1, 1.15, 1] }}
          transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
        >
          <Heart className="size-10 fill-rose-500 text-rose-500" aria-hidden />
        </motion.div>
      </div>

      <p className="font-display mt-6 text-xl font-semibold text-stone-800">
        Waiting for your person to join…
      </p>
      <p className="mt-2 max-w-sm text-center text-sm text-stone-500">
        On their phone they tap <span className="font-medium text-stone-700">Join a booth</span> and
        enter this code. The booth opens the moment they are in.
      </p>

      {!connected && (
        <div className="mt-6 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-700">
          <WifiOff className="size-4" aria-hidden />
          Connection wobbly — give it a second, we are retrying.
        </div>
      )}

      <Button
        variant="ghost"
        onClick={onExit}
        className="mt-10 text-stone-500 hover:bg-rose-50 hover:text-rose-700"
      >
        <ChevronLeft className="size-4" aria-hidden />
        Cancel the booth
      </Button>

    </div>
  )
}
