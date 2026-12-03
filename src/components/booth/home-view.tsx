'use client'

import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowRight, Camera, HeartHandshake, Images, KeyRound, Link2, Loader2, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface HomeViewProps {
  defaultName: string
  onPassStart: (name: string) => void
  onOpenCode: (code: string) => void
  onCreate: (name: string) => Promise<void>
  onJoin: (code: string, name: string, token: string) => Promise<void>
  onSolo: () => void
  onGallery: () => void
}

type Panel = 'pass' | 'live' | null
type LivePanel = 'create' | 'join' | null

/** Parse a live-booth invite: a full link (…/?booth=CODE&t=TOKEN), a compact
 *  `CODE-TOKEN` pair, or a bare code (which cannot join on its own). */
function parseInvite(raw: string): { code: string; token: string | null } | null {
  const value = raw.trim()
  if (!value) return null
  try {
    const url = new URL(value)
    const booth = url.searchParams.get('booth')
    const token = url.searchParams.get('t')
    if (booth) {
      return {
        code: booth.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8),
        token: token ?? null,
      }
    }
  } catch {
    /* not a URL — try the compact form */
  }
  const compact = /^([A-Za-z0-9]{4})-([A-Za-z0-9_-]+)$/.exec(value.replace(/\s+/g, ''))
  if (compact) return { code: compact[1]!.toUpperCase(), token: compact[2]! }
  const bare = value.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (/^[A-Z0-9]{4}$/.test(bare)) return { code: bare, token: null }
  return null
}

const STEPS = [
  { title: 'Pick your layout, take your poses', detail: '2, 4, 6 or 8 shots — 4 by default' },
  { title: 'Send the booth link over', detail: 'they open it on any phone or laptop' },
  { title: 'They match your vibe', detail: 'they see your photos while posing — the strip develops when both sides are done' },
]

export function HomeView({
  defaultName,
  onPassStart,
  onOpenCode,
  onCreate,
  onJoin,
  onSolo,
  onGallery,
}: HomeViewProps) {
  const [panel, setPanel] = useState<Panel>(null)
  const [livePanel, setLivePanel] = useState<LivePanel>(null)
  const [name, setName] = useState('')
  const [invite, setInvite] = useState('')
  const [openCode, setOpenCode] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setName(defaultName)
  }, [defaultName])

  useEffect(() => {
    try {
      if (!defaultName) {
        const stored = localStorage.getItem('booth-for-two-name')
        if (stored) setName(stored)
      }
    } catch {
      /* private mode etc. — not important */
    }
  }, [])

  /* An invite link (?booth=CODE&t=TOKEN) opens the join panel, prefilled —
     reading window during render would cause a hydration mismatch. */
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search)
      const booth = params.get('booth')
      const token = params.get('t')
      if (booth && token) {
        setInvite(`${booth.toUpperCase()}-${token}`)
        setPanel('live')
        setLivePanel('join')
      }
    } catch {
      /* ignore */
    }
  }, [])

  const rememberName = (value: string) => {
    try {
      localStorage.setItem('booth-for-two-name', value)
    } catch {
      /* ignore */
    }
  }

  const handlePassStart = () => {
    if (!name.trim() || busy) return
    rememberName(name.trim())
    onPassStart(name.trim())
  }

  const handleOpenCode = () => {
    const clean = openCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (clean.length < 4) return
    onOpenCode(clean.slice(0, 8))
  }

  const handleCreate = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    rememberName(name.trim())
    try {
      await onCreate(name.trim())
    } finally {
      setBusy(false)
    }
  }

  const handleJoin = async () => {
    const parsedInvite = parseInvite(invite)
    if (!name.trim() || !parsedInvite || !parsedInvite.token || busy) return
    setBusy(true)
    rememberName(name.trim())
    try {
      await onJoin(parsedInvite.code, name.trim(), parsedInvite.token)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="py-8 sm:py-12">
      <div className="mx-auto max-w-2xl text-center">
        <div className="mx-auto flex size-16 items-center justify-center rounded-3xl bg-rose-600 text-white shadow-lg shadow-rose-200">
          <HeartHandshake className="size-8" aria-hidden />
        </div>
        <h1 className="font-display mt-5 text-4xl font-bold tracking-tight text-stone-900 sm:text-5xl">
          Booth for Two
        </h1>
        <p className="mt-3 text-base text-stone-600 sm:text-lg">
          A photobooth for long-distance love. Pick your layout — 2, 4, 6 or 8
          poses — send the booth link over, and your strip develops the moment
          you&apos;ve both posed — no scheduling, no timezones.
        </p>
      </div>

      <div className="mx-auto mt-8 grid max-w-3xl gap-4 sm:grid-cols-2">
        {/* Pass the booth — featured */}
        <button
          type="button"
          onClick={() => {
            setPanel(panel === 'pass' ? null : 'pass')
            setLivePanel(null)
          }}
          aria-expanded={panel === 'pass'}
          className={`relative rounded-2xl border p-5 text-left transition-all hover:-translate-y-0.5 hover:shadow-lg ${
            panel === 'pass'
              ? 'border-rose-300 bg-rose-50/80 shadow-md shadow-rose-100'
              : 'border-rose-100 bg-white shadow-sm'
          }`}
        >
          <span className="absolute right-4 top-4 rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
            No syncing needed
          </span>
          <span className="flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-600">
              <Send className="size-5" aria-hidden />
            </span>
            <span>
              <span className="block font-semibold text-stone-900">Pass the booth</span>
              <span className="block text-sm text-stone-500">
                Do your part now, send the link, they finish theirs later
              </span>
            </span>
          </span>
        </button>

        {/* Live booth */}
        <button
          type="button"
          onClick={() => {
            setPanel(panel === 'live' ? null : 'live')
            setLivePanel(null)
          }}
          aria-expanded={panel === 'live'}
          className={`rounded-2xl border p-5 text-left transition-all hover:-translate-y-0.5 hover:shadow-lg ${
            panel === 'live'
              ? 'border-rose-300 bg-rose-50/80 shadow-md shadow-rose-100'
              : 'border-rose-100 bg-white shadow-sm'
          }`}
        >
          <span className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-amber-100 text-amber-600">
              <KeyRound className="size-5" aria-hidden />
            </span>
            <span>
              <span className="block font-semibold text-stone-900">Pose together, live</span>
              <span className="block text-sm text-stone-500">
                Same countdown on both phones, at the same moment
              </span>
            </span>
          </span>
        </button>

        {/* Solo */}
        <button
          type="button"
          onClick={onSolo}
          className="rounded-2xl border border-rose-100 bg-white p-5 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-lg"
        >
          <span className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-pink-100 text-pink-600">
              <Camera className="size-5" aria-hidden />
            </span>
            <span>
              <span className="block font-semibold text-stone-900">Solo session</span>
              <span className="block text-sm text-stone-500">
                Just you, 2–8 poses, one cute strip
              </span>
            </span>
          </span>
        </button>

        {/* Gallery */}
        <button
          type="button"
          onClick={onGallery}
          className="rounded-2xl border border-rose-100 bg-white p-5 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-lg"
        >
          <span className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-orange-100 text-orange-600">
              <Images className="size-5" aria-hidden />
            </span>
            <span>
              <span className="block font-semibold text-stone-900">Our gallery</span>
              <span className="block text-sm text-stone-500">
                Every strip you two have saved
              </span>
            </span>
          </span>
        </button>
      </div>

      <AnimatePresence initial={false}>
        {panel && (
          <motion.div
            key={panel}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: 'easeInOut' }}
            className="overflow-hidden"
          >
            <div className="mx-auto mt-5 max-w-xl rounded-2xl border border-rose-200 bg-white p-6 shadow-lg shadow-rose-100/60">
              {panel === 'pass' ? (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="pass-name">Your name</Label>
                    <Input
                      id="pass-name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="What should they call you?"
                      maxLength={24}
                      onKeyDown={(event) => event.key === 'Enter' && handlePassStart()}
                    />
                  </div>
                  <Button
                    onClick={handlePassStart}
                    disabled={!name.trim() || busy}
                    className="w-full bg-rose-600 hover:bg-rose-700"
                  >
                    Start my part
                  </Button>
                  <p className="text-center text-xs text-stone-500">
                    2, 4, 6 or 8 poses — 4 by default, with a 5-second breather
                    you can change. Pick the layout right before the booth
                    starts, then get a link to send to your person. They&apos;ll see
                    your photos while they pose, so they can match your vibe.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant={livePanel === 'create' ? 'default' : 'outline'}
                      onClick={() => setLivePanel('create')}
                      className={livePanel === 'create' ? 'bg-rose-600 hover:bg-rose-700' : ''}
                    >
                      Create a booth
                    </Button>
                    <Button
                      variant={livePanel === 'join' ? 'default' : 'outline'}
                      onClick={() => setLivePanel('join')}
                      className={livePanel === 'join' ? 'bg-rose-600 hover:bg-rose-700' : ''}
                    >
                      Join with a code
                    </Button>
                  </div>
                  {livePanel === 'create' && (
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="booth-name">Your name</Label>
                        <Input
                          id="booth-name"
                          value={name}
                          onChange={(event) => setName(event.target.value)}
                          placeholder="What should they call you?"
                          maxLength={24}
                          onKeyDown={(event) => event.key === 'Enter' && void handleCreate()}
                        />
                      </div>
                      <Button
                        onClick={() => void handleCreate()}
                        disabled={!name.trim() || busy}
                        className="w-full bg-rose-600 hover:bg-rose-700"
                      >
                        {busy ? (
                          <>
                            <Loader2 className="size-4 animate-spin" aria-hidden /> Opening your booth…
                          </>
                        ) : (
                          'Open our booth'
                        )}
                      </Button>
                      <p className="text-center text-xs text-stone-500">
                        You will get an invite link to send to your partner —
                        it opens the booth on their side right away.
                      </p>
                    </div>
                  )}
                  {livePanel === 'join' && (
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="booth-invite">Invite link from your partner</Label>
                        <Input
                          id="booth-invite"
                          value={invite}
                          onChange={(event) => setInvite(event.target.value)}
                          placeholder="Paste the invite link they sent"
                          onKeyDown={(event) => event.key === 'Enter' && void handleJoin()}
                        />
                        <p className="text-xs text-stone-400">
                          The link looks like <span className="font-mono">…/?booth=ABCD&amp;t=…</span> — the
                          code alone can&apos;t open a booth, so ask for the full link.
                        </p>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="join-name">Your name</Label>
                        <Input
                          id="join-name"
                          value={name}
                          onChange={(event) => setName(event.target.value)}
                          placeholder="Your name"
                          maxLength={24}
                        />
                      </div>
                      <Button
                        onClick={() => void handleJoin()}
                        disabled={!name.trim() || !parseInvite(invite)?.token || busy}
                        className="w-full bg-rose-600 hover:bg-rose-700"
                      >
                        {busy ? (
                          <>
                            <Loader2 className="size-4 animate-spin" aria-hidden /> Joining…
                          </>
                        ) : (
                          'Join the booth'
                        )}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* open a shared booth by code */}
      <div className="mx-auto mt-6 max-w-xl">
        <div className="flex items-center gap-3 rounded-2xl border border-rose-100 bg-white/70 p-4">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-600">
            <Link2 className="size-4" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-stone-800">Got a booth link from your person?</p>
            <p className="text-xs text-stone-500">Or just the code — type it here</p>
          </div>
          <Input
            value={openCode}
            onChange={(event) =>
              setOpenCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
            }
            onKeyDown={(event) => event.key === 'Enter' && handleOpenCode()}
            placeholder="CODE"
            maxLength={8}
            aria-label="Booth code"
            className="w-28 text-center font-mono font-semibold tracking-[0.2em]"
          />
          <Button
            size="sm"
            onClick={handleOpenCode}
            disabled={openCode.trim().length < 4}
            className="shrink-0 bg-rose-600 hover:bg-rose-700"
          >
            Open
            <ArrowRight className="size-4" aria-hidden />
          </Button>
        </div>
      </div>

      <div className="mx-auto mt-10 max-w-3xl">
        <div className="grid gap-3 sm:grid-cols-3">
          {STEPS.map((step, index) => (
            <div
              key={step.title}
              className="rounded-2xl border border-rose-100 bg-white/70 p-4 text-center"
            >
              <div className="font-display mx-auto flex size-7 items-center justify-center rounded-full bg-rose-100 text-sm font-bold text-rose-600">
                {index + 1}
              </div>
              <p className="mt-2 text-sm font-medium text-stone-800">{step.title}</p>
              <p className="text-xs text-stone-500">{step.detail}</p>
            </div>
          ))}
        </div>
        <p className="mt-6 text-center text-xs text-stone-400">
          Works best on a phone or laptop with a camera. No camera? The booth has a demo mode.
        </p>
      </div>
    </div>
  )
}
