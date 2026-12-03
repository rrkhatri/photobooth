'use client'

import { HeartHandshake } from 'lucide-react'
import { FloatingHearts } from '@/components/booth/hearts-bg'

/**
 * Shared page chrome: floating hearts, the little header and the footer.
 */
export function BoothShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-col bg-gradient-to-b from-rose-50 via-[#fffaf7] to-orange-50">
      <FloatingHearts />

      <header className="relative z-10">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-center gap-2 px-4 pt-5">
          <HeartHandshake className="size-5 text-rose-600" aria-hidden />
          <span className="font-display text-lg font-bold tracking-tight text-stone-900">
            Booth for Two
          </span>
        </div>
      </header>

      <main className="relative z-10 mx-auto w-full max-w-5xl flex-1 px-4 pb-12 sm:px-6">
        {children}
      </main>

      <footer className="relative z-10 mt-auto border-t border-rose-100/70 bg-white/70 backdrop-blur">
        <div className="mx-auto max-w-5xl px-4 py-4 text-center text-xs text-stone-500">
          Booth for Two — made with love for the miles in between
        </div>
      </footer>
    </div>
  )
}
