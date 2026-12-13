'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowLeft, ChevronLeft, Heart, HeartHandshake, Loader2, SearchX, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useToast } from '@/hooks/use-toast'
import { BoothShell } from '@/components/booth/booth-shell'
import { BoothView, type BoothSocketApi } from '@/components/booth/booth-view'
import { ShareView } from '@/components/booth/share-view'
import { ResultView, type StripContext } from '@/components/booth/result-view'
import { confirmSessionReady } from '@/components/booth/ack'
import {
  DEFAULT_CAPTION_COUPLE,
  photoShapeCss,
  passMarkerKey,
  type PassSession,
  type PassSessionComplete,
  type PhotoShapeId,
} from '@/components/booth/types'

type PagePhase =
  | 'loading'
  | 'join'
  | 'share'
  | 'booth'
  | 'submitting'
  | 'submit-failed'
  | 'result'
  | 'expired'
  | 'notfound'
  | 'error'

/** The partner booth never touches the live relay — it is a local capture. */
const NOOP_SOCKET: BoothSocketApi = {
  startSession: () => {},
  sendPhoto: () => {},
  sendComplete: () => {},
  sendPreviewFrame: () => {},
  setFrameHandler: () => {},
}

/** POST with a couple of retries for transient network hiccups. */
async function postJsonRetry(url: string, body: unknown, attempts = 3): Promise<Response | null> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (response.ok) return response
      if (response.status >= 400 && response.status < 500) return response // retrying won't help
    } catch {
      /* network hiccup — try again in a moment */
    }
    await new Promise((resolve) => setTimeout(resolve, 900))
  }
  return null
}

function buildStripContext(data: PassSessionComplete): StripContext {
  return {
    mode: 'couple',
    nameA: data.nameA || 'Partner 1',
    nameB: data.nameB || 'Partner 2',
    photosA: data.photosA,
    photosB: data.photosB,
    caption: DEFAULT_CAPTION_COUPLE,
    date: new Date(data.completedAt),
    roomCode: data.code,
    photoShape: data.photoShape,
  }
}

/** The creator's photos, shown to the partner before and during their part —
    so they can improvise and match the vibe. Tiles take the session's shape. */
function VibePreview({
  name,
  photos,
  shotCount,
  photoShape,
}: {
  name: string
  photos: string[]
  shotCount: number
  photoShape: PhotoShapeId
}) {
  const visible = photos.filter(Boolean)
  if (visible.length === 0) return null
  return (
    <div className="mt-5 rounded-2xl border border-rose-100 bg-rose-50/60 p-4">
      <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-rose-600">
        <Sparkles className="size-3.5" aria-hidden />
        {name}&apos;s vibe — steal it or riff on it
      </p>
      <div className="mt-3 grid grid-cols-4 gap-2">
        {Array.from({ length: shotCount }).map((_, index) => (
          <div
            key={index}
            className="w-full overflow-hidden rounded-lg border border-rose-200 bg-white"
            style={{ aspectRatio: photoShapeCss(photoShape) }}
          >
            {photos[index] ? (
              <img
                src={photos[index]}
                alt={`${name}'s pose ${index + 1}`}
                className="size-full object-cover"
              />
            ) : (
              <div className="flex size-full items-center justify-center">
                <div className="size-2 rounded-full bg-rose-200" />
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="mt-2.5 text-xs text-stone-500">
        Their photos stay on screen the whole time you&apos;re posing — match a pose,
        mirror an energy, or do your own thing.
      </p>
    </div>
  )
}

export default function BoothSessionPage() {
  const params = useParams<{ code: string }>()
  const router = useRouter()
  const { toast } = useToast()
  const code = useMemo(
    () =>
      (params?.code ?? '')
        .toString()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 8),
    [params],
  )

  const [phase, setPhase] = useState<PagePhase>('loading')
  const [session, setSession] = useState<PassSession | null>(null)
  const [name, setName] = useState('')
  const [myPhotos, setMyPhotos] = useState<string[] | null>(null)
  const [ctx, setCtx] = useState<StripContext | null>(null)
  const [round, setRound] = useState(0)
  const creatorRef = useRef(false)

  /* ---------- initial load ---------- */

  useEffect(() => {
    try {
      const stored = localStorage.getItem('booth-for-two-name')
      if (stored) setName(stored)
      creatorRef.current = localStorage.getItem(passMarkerKey(code)) === '1'
    } catch {
      /* private mode etc. — not important */
    }

    let cancelled = false
    const load = async () => {
      try {
        const response = await fetch(`/api/sessions/${code}`, { cache: 'no-store' })
        if (cancelled) return
        if (response.status === 404) {
          setPhase('notfound')
          return
        }
        if (!response.ok) throw new Error('load failed')
        const data = (await response.json()) as PassSession
        if (cancelled) return
        setSession(data)
        if (data.status === 'complete') {
          setCtx(buildStripContext(data))
          setPhase('result')
          // this device now holds the finished strip — confirm readiness
          // (idempotent; the expiry countdown starts once both devices did)
          confirmSessionReady(code, creatorRef.current ? 'a' : 'b')
        } else if (data.status === 'expired') {
          setPhase('expired')
        } else {
          // creators land on the share view, everyone else takes the partner part
          setPhase(creatorRef.current ? 'share' : 'join')
        }
      } catch {
        if (!cancelled) setPhase('error')
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [code])

  /* ---------- partner flow ---------- */

  const rememberName = (value: string) => {
    try {
      localStorage.setItem('booth-for-two-name', value)
    } catch {
      /* ignore */
    }
  }

  const startPartnerPart = () => {
    const clean = name.trim()
    if (!clean) return
    rememberName(clean)
    setMyPhotos(null)
    setRound((value) => value + 1)
    setPhase('booth')
  }

  const submitPartnerPart = useCallback(
    async (photos: string[]) => {
      setPhase('submitting')
      const response = await postJsonRetry(`/api/sessions/${code}/partner`, {
        name: name.trim(),
        photos,
      })

      if (!response || !response.ok) {
        const message =
          response && response.status === 409
            ? 'This booth is already complete — opening the strip instead.'
            : 'Could not save your poses — please try again.'
        toast({
          title: 'Hmm, that didn\'t work',
          description: message,
          variant: 'destructive',
        })
        setPhase('submit-failed')
        return
      }

      /* both sides are done — fetch the finished session and develop the strip */
      try {
        const fetchResponse = await fetch(`/api/sessions/${code}`, { cache: 'no-store' })
        if (!fetchResponse.ok) throw new Error('reload failed')
        const data = (await fetchResponse.json()) as PassSession
        if (data.status === 'complete') {
          setSession(data)
          setCtx(buildStripContext(data))
          setPhase('result')
          // the partner's device now holds the finished strip
          confirmSessionReady(code, 'b')
          return
        }
        if (data.status === 'expired') {
          setPhase('expired')
          return
        }
        throw new Error('session not complete')
      } catch {
        setPhase('error')
      }
    },
    [code, name, toast],
  )

  const handleBoothComplete = useCallback(
    (photos: string[], _gapSeconds: number, _shotCount: number, _photoShape: PhotoShapeId) => {
      setMyPhotos(photos)
      void submitPartnerPart(photos)
    },
    [submitPartnerPart],
  )

  const goHome = () => router.push('/')

  /* ---------- render ---------- */

  const title = session?.status === 'awaiting-partner' ? session.nameA : 'Your person'

  return (
    <BoothShell>
      <AnimatePresence mode="wait">
        <motion.div
          key={phase}
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.25, ease: 'easeOut' }}
        >
          {phase === 'loading' && (
            <div className="flex flex-col items-center gap-3 py-24">
              <Loader2 className="size-8 animate-spin text-rose-400" aria-hidden />
              <p className="text-sm text-stone-500">Opening your booth…</p>
            </div>
          )}

          {phase === 'notfound' && (
            <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
              <span className="flex size-16 items-center justify-center rounded-3xl bg-rose-100 text-rose-500">
                <SearchX className="size-8" aria-hidden />
              </span>
              <h1 className="font-display text-2xl font-bold text-stone-900">
                This booth isn&apos;t here
              </h1>
              <p className="max-w-sm text-sm text-stone-500">
                The booth code <span className="font-mono font-semibold">{code}</span> doesn&apos;t
                exist (or expired). Double-check the link your partner sent — they can resend it
                any time.
              </p>
              <Button onClick={goHome} className="bg-rose-600 hover:bg-rose-700">
                <HeartHandshake className="size-4" aria-hidden />
                Back to home
              </Button>
            </div>
          )}

          {phase === 'error' && (
            <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
              <span className="flex size-16 items-center justify-center rounded-3xl bg-amber-100 text-amber-600">
                <SearchX className="size-8" aria-hidden />
              </span>
              <h1 className="font-display text-2xl font-bold text-stone-900">
                The booth hiccuped
              </h1>
              <p className="max-w-sm text-sm text-stone-500">
                We couldn&apos;t reach this booth just now. It usually works on a second try.
              </p>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => router.refresh()} className="border-rose-200 text-rose-700 hover:bg-rose-50">
                  Try again
                </Button>
                <Button onClick={goHome} className="bg-rose-600 hover:bg-rose-700">
                  Back to home
                </Button>
              </div>
            </div>
          )}

          {phase === 'join' && session?.status === 'awaiting-partner' && (
            <div className="mx-auto max-w-md py-8 sm:py-12">
              <div className="rounded-2xl border border-rose-200 bg-white p-6 shadow-lg shadow-rose-100/60 sm:p-8">
                <div className="flex flex-col items-center text-center">
                  <p className="rounded-full border border-rose-100 bg-rose-50 px-4 py-1 font-mono text-sm font-semibold tracking-[0.25em] text-rose-600">
                    {code}
                  </p>
                  <h1 className="font-display mt-4 text-2xl font-bold text-stone-900 sm:text-3xl">
                    {title} left you {session.shotCount}{' '}
                    {session.shotCount === 1 ? 'pose' : 'poses'}
                  </h1>
                  <p className="mt-2 text-sm text-stone-500">
                    No rush — take your part whenever you like. The strip finishes the moment
                    you&apos;re done.
                  </p>
                </div>

                <VibePreview
                  name={session.nameA}
                  photos={session.photosA ?? []}
                  shotCount={session.shotCount}
                  photoShape={session.photoShape}
                />

                <div className="mt-6 space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="partner-name">Your name</Label>
                    <Input
                      id="partner-name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      onKeyDown={(event) => event.key === 'Enter' && startPartnerPart()}
                      placeholder="What should they call you?"
                      maxLength={24}
                    />
                  </div>
                  <Button
                    onClick={startPartnerPart}
                    disabled={!name.trim()}
                    className="font-display h-12 w-full bg-rose-600 text-base font-semibold hover:bg-rose-700"
                  >
                    Start my part
                  </Button>
                  <p className="text-center text-xs text-stone-400">
                    {session.shotCount} {session.shotCount === 1 ? 'pose' : 'poses'},{' '}
                    {session.gapSeconds}{' '}
                    {session.gapSeconds === 1 ? 'second' : 'seconds'} between shots — the same
                    pace {title} chose for this booth. You can tweak it before you start.
                  </p>
                </div>
              </div>
            </div>
          )}

          {phase === 'booth' && session?.status === 'awaiting-partner' && (
            <BoothView
              key={round}
              mode="pass"
              myName={name}
              roomCode={code}
              partnerName={session.nameA}
              partnerOnline={false}
              sessionRunning={false}
              partnerPhotos={session.photosA ?? []}
              lockedShotCount={session.shotCount}
              lockedPhotoShape={session.photoShape}
              initialGap={session.gapSeconds}
              subtitle={`${session.nameA}'s photos are pinned on screen — match their vibe`}
              socket={NOOP_SOCKET}
              onComplete={handleBoothComplete}
              onExit={() => setPhase('join')}
            />
          )}

          {phase === 'submitting' && (
            <div className="flex flex-col items-center gap-4 py-24 text-center">
              <div className="relative flex size-16 items-center justify-center">
                <motion.span
                  className="absolute inset-0 rounded-full bg-rose-200/60"
                  animate={{ scale: [1, 1.5], opacity: [0.7, 0] }}
                  transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
                />
                <motion.div animate={{ scale: [1, 1.15, 1] }} transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}>
                  <Heart className="size-10 fill-rose-500 text-rose-500" aria-hidden />
                </motion.div>
              </div>
              <h1 className="font-display text-xl font-semibold text-stone-800">
                Both sides are done…
              </h1>
              <p className="max-w-xs text-sm text-stone-500">
                Developing your strip — {title} gets it the moment they open the booth.
              </p>
            </div>
          )}

          {phase === 'submit-failed' && (
            <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
              <span className="flex size-16 items-center justify-center rounded-3xl bg-amber-100 text-amber-600">
                <SearchX className="size-8" aria-hidden />
              </span>
              <h1 className="font-display text-2xl font-bold text-stone-900">
                Your poses didn&apos;t save
              </h1>
              <p className="max-w-sm text-sm text-stone-500">
                Nothing is lost yet — one more try usually does it.
              </p>
              <div className="flex gap-2">
                {myPhotos ? (
                  <Button
                    onClick={() => void submitPartnerPart(myPhotos)}
                    className="bg-rose-600 hover:bg-rose-700"
                  >
                    Try again
                  </Button>
                ) : (
                  <Button onClick={() => setPhase('join')} className="bg-rose-600 hover:bg-rose-700">
                    Back to the booth
                  </Button>
                )}
                <Button variant="ghost" onClick={goHome} className="text-stone-500">
                  Back to home
                </Button>
              </div>
            </div>
          )}

          {phase === 'share' && (
            <ShareView
              code={code}
              heading="Waiting for your partner's poses"
              onSessionComplete={(data) => {
                if (data.status === 'complete') {
                  setSession(data)
                  setCtx(buildStripContext(data))
                  setPhase('result')
                  // the creator's device now holds the finished strip
                  confirmSessionReady(code, 'a')
                } else if (data.status === 'expired') {
                  setPhase('expired')
                }
              }}
              onContinueAsPartner={() => setPhase('join')}
              onExit={goHome}
            />
          )}

          {phase === 'expired' && (
            <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
              <span className="flex size-16 items-center justify-center rounded-3xl bg-stone-100 text-stone-400">
                <HeartHandshake className="size-8" aria-hidden />
              </span>
              <h1 className="font-display text-2xl font-bold text-stone-900">
                This booth&apos;s photos have expired
              </h1>
              <p className="max-w-sm text-sm text-stone-500">
                The strip was here — after both of you saw it, the photos were
                automatically removed, just the memory of the booth remains.
                Start a new one any time.
              </p>
              <Button onClick={goHome} className="bg-rose-600 hover:bg-rose-700">
                <HeartHandshake className="size-4" aria-hidden />
                Back to home
              </Button>
            </div>
          )}

          {phase === 'result' && ctx && (
            <div>
              <ResultView ctx={ctx} onExit={goHome} />
              <div className="mt-2 flex justify-center">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={goHome}
                  className="gap-1 text-stone-500 hover:bg-rose-50 hover:text-rose-700"
                >
                  <ChevronLeft className="size-4" aria-hidden />
                  Start a new booth
                </Button>
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      {/* subtle home affordance while capturing */}
      {(phase === 'booth' || phase === 'submitting') && (
        <div className="mt-8 flex justify-center">
          <Button
            variant="ghost"
            size="sm"
            onClick={goHome}
            className="gap-1 text-stone-400 hover:bg-rose-50 hover:text-rose-700"
          >
            <ArrowLeft className="size-4" aria-hidden />
            Home
          </Button>
        </div>
      )}
    </BoothShell>
  )
}
