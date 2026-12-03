'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { CameraOff, ChevronLeft, Heart, Loader2, RefreshCw, Sparkles, Video, VideoOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { FILTERS, POSE_PROMPTS, SHOT_COUNT, filterCss, type BoothMode, DEFAULT_GAP_SECONDS, GAP_STORAGE_KEY, clampGapSeconds } from './types'
import { renderDemoPhoto } from './demo'
import { playShutter, playTick } from './audio'
import { GapControl } from './gap-control'

export interface BoothSocketApi {
  startSession: (gapSeconds: number) => void
  sendPhoto: (index: number, photo: string) => void
  sendComplete: () => void
  sendPreviewFrame: (frame: string) => void
  setFrameHandler: (cb: ((frame: string) => void) | null) => void
}

interface BoothViewProps {
  mode: BoothMode
  myName: string
  roomCode: string | null
  partnerName: string | null
  partnerOnline: boolean
  sessionRunning: boolean
  partnerPhotos: string[]
  /** wait between shots broadcast by the partner who started (live mode) */
  sessionGap?: number | null
  /** prefill the pace setting — pass mode uses the creator's chosen gap */
  initialGap?: number
  /** custom header subtitle (pass mode) */
  subtitle?: string | null
  socket: BoothSocketApi
  onComplete: (photos: string[], gapSeconds: number) => void
  onExit: () => void
}

type CameraState = 'requesting' | 'ready' | 'denied' | 'unavailable'
type Phase = 'idle' | 'running' | 'developing'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function PhotoSlot({ photo, label }: { photo?: string; label: string }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <div
        className={`aspect-[4/3] w-16 overflow-hidden rounded-lg border sm:w-[4.5rem] ${
          photo ? 'border-rose-300 bg-white' : 'border-dashed border-stone-300 bg-stone-100'
        }`}
      >
        {photo ? (
           
          <img src={photo} alt={`${label} photo`} className="size-full object-cover" />
        ) : (
          <div className="flex size-full items-center justify-center">
            <div className="size-2 rounded-full bg-stone-300" />
          </div>
        )}
      </div>
    </div>
  )
}

export function BoothView({
  mode,
  roomCode,
  partnerName,
  partnerOnline,
  sessionRunning,
  partnerPhotos,
  sessionGap,
  initialGap,
  subtitle,
  socket,
  onComplete,
  onExit,
}: BoothViewProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const pipRef = useRef<HTMLImageElement>(null)
  const runningRef = useRef(false)
  const filterIdRef = useRef('original')
  const demoModeRef = useRef(false)
  const sessionStartedRef = useRef(false)
  const lastFrameAtRef = useRef(0)

  const [cameraState, setCameraState] = useState<CameraState>('requesting')
  const [demoMode, setDemoMode] = useState(() => {
    try {
      return localStorage.getItem('booth-demo-mode') === '1'
    } catch {
      return false
    }
  })
  const toggleDemoMode = (value: boolean) => {
    setDemoMode(value)
    try {
      localStorage.setItem('booth-demo-mode', value ? '1' : '0')
    } catch {
      /* ignore */
    }
  }
  const [retryToken, setRetryToken] = useState(0)
  const [filterId, setFilterId] = useState('original')
  const [phase, setPhase] = useState<Phase>('idle')
  const [countdown, setCountdown] = useState<number | null>(null)
  const [activePrompt, setActivePrompt] = useState<string | null>(null)
  const [flash, setFlash] = useState(false)
  const [capturedPreview, setCapturedPreview] = useState<string | null>(null)
  const [photos, setPhotos] = useState<string[]>([])
  const [previewOn, setPreviewOn] = useState(true)
  const [pipLive, setPipLive] = useState(false)
  /* Seconds between shots — configured before the capturing starts.
     Prefilled from the session (pass mode) or the last used value, default 5s. */
  const [gapSeconds, setGapSeconds] = useState(() => {
    if (initialGap) return clampGapSeconds(initialGap)
    try {
      const stored = localStorage.getItem(GAP_STORAGE_KEY)
      if (stored !== null) return clampGapSeconds(Number(stored))
    } catch {
      /* ignore */
    }
    return DEFAULT_GAP_SECONDS
  })

  filterIdRef.current = filterId
  demoModeRef.current = demoMode
  const gapRef = useRef(gapSeconds)
  gapRef.current = gapSeconds

  const changeGap = (value: number) => {
    const clamped = clampGapSeconds(value)
    setGapSeconds(clamped)
    gapRef.current = clamped
    try {
      localStorage.setItem(GAP_STORAGE_KEY, String(clamped))
    } catch {
      /* ignore */
    }
  }

  /* ---------- camera ---------- */

  useEffect(() => {
    let stream: MediaStream | null = null
    let cancelled = false
    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setCameraState('unavailable')
          return
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        })
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          try {
            await video.play()
          } catch {
            /* autoplay policies — video is muted, usually fine */
          }
        }
        setCameraState('ready')
      } catch {
        setCameraState('denied')
      }
    })()
    return () => {
      cancelled = true
      stream?.getTracks().forEach((track) => track.stop())
    }
  }, [retryToken])

  /* ---------- capture ---------- */

  const capturePhoto = (): string | null => {
    const video = videoRef.current
    if (!video || video.readyState < 2 || !video.videoWidth) return null
    const canvas = document.createElement('canvas')
    canvas.width = 720
    canvas.height = 540
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.save()
    // mirror like a selfie preview
    ctx.translate(canvas.width, 0)
    ctx.scale(-1, 1)
    // center-crop the video to 4:3
    const vw = video.videoWidth
    const vh = video.videoHeight
    const target = 4 / 3
    const src = vw / vh
    let sw = vw
    let sh = vh
    let sx = 0
    let sy = 0
    if (src > target) {
      sw = vh * target
      sx = (vw - sw) / 2
    } else {
      sh = vw / target
      sy = (vh - sh) / 2
    }
    const css = filterCss(filterIdRef.current)
    if (css && css !== 'none') ctx.filter = css
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, 720, 540)
    ctx.restore()
    return canvas.toDataURL('image/jpeg', 0.85)
  }

  const runSession = useCallback(async () => {
    if (runningRef.current) return
    runningRef.current = true
    setPhase('running')
    setPhotos([])
    setCapturedPreview(null)
    try {
      const gap = gapRef.current
      const captured: string[] = []
      for (let i = 0; i < SHOT_COUNT; i++) {
        setActivePrompt(POSE_PROMPTS[i])
        setCapturedPreview(null)
        // the configured wait between shots: a countdown you can pose to
        for (let n = gap; n >= 1; n--) {
          setCountdown(n)
          playTick()
          await sleep(1000)
          if (!runningRef.current) return
        }
        setCountdown(null)
        setFlash(true)
        playShutter()
        const photo = demoModeRef.current
          ? await renderDemoPhoto(i)
          : (capturePhoto() ?? (await renderDemoPhoto(i)))
        if (mode === 'couple') socket.sendPhoto(i, photo)
        captured[i] = photo
        setPhotos((prev) => {
          const next = [...prev]
          next[i] = photo
          return next
        })
        await sleep(150)
        setFlash(false)
        setCapturedPreview(photo)
        await sleep(1250)
        if (!runningRef.current) return
      }
      setCapturedPreview(null)
      setActivePrompt(null)
      if (mode === 'couple') socket.sendComplete()
      setPhase('developing')
      onComplete(captured, gap)
    } finally {
      runningRef.current = false
    }
  }, [mode, socket, onComplete])

  const runSessionRef = useRef(runSession)
  useEffect(() => {
    runSessionRef.current = runSession
  }, [runSession])

  useEffect(() => {
    if (sessionRunning && !sessionStartedRef.current) {
      sessionStartedRef.current = true
      // our partner started on their phone — run at their broadcast pace
      if (typeof sessionGap === 'number' && sessionGap >= 1) {
        setGapSeconds(sessionGap)
        gapRef.current = sessionGap
      }
      void runSessionRef.current()
    }
    if (!sessionRunning) {
      sessionStartedRef.current = false
    }
  }, [sessionRunning, sessionGap])

  useEffect(() => {
    return () => {
      runningRef.current = false
    }
  }, [])

  /* ---------- partner live preview ---------- */

  useEffect(() => {
    socket.setFrameHandler((frame) => {
      if (pipRef.current) {
        pipRef.current.src = frame
        lastFrameAtRef.current = Date.now()
        if (!pipLive) setPipLive(true)
      }
    })
    return () => socket.setFrameHandler(null)
     
  }, [socket])

  useEffect(() => {
    if (mode !== 'couple' || !previewOn || cameraState !== 'ready' || !partnerOnline) return
    const previewCanvas = document.createElement('canvas')
    previewCanvas.width = 160
    previewCanvas.height = 120
    const ctx = previewCanvas.getContext('2d')
    if (!ctx) return
    const interval = setInterval(() => {
      const video = videoRef.current
      if (!video || video.readyState < 2 || !video.videoWidth) return
      ctx.save()
      ctx.translate(160, 0)
      ctx.scale(-1, 1)
      const vw = video.videoWidth
      const vh = video.videoHeight
      const target = 4 / 3
      const src = vw / vh
      let sw = vw
      let sh = vh
      let sx = 0
      let sy = 0
      if (src > target) {
        sw = vh * target
        sx = (vw - sw) / 2
      } else {
        sh = vw / target
        sy = (vh - sh) / 2
      }
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, 160, 120)
      ctx.restore()
      socket.sendPreviewFrame(previewCanvas.toDataURL('image/jpeg', 0.4))
    }, 220)
    return () => clearInterval(interval)
  }, [mode, previewOn, cameraState, partnerOnline, socket])

  const startEnabled =
    phase === 'idle' &&
    (demoMode || cameraState === 'ready') &&
    (mode !== 'couple' || partnerOnline)

  const handleStart = () => {
    if (!startEnabled) return
    if (mode === 'couple') {
      // tapping start broadcasts this pace to both phones
      socket.startSession(gapRef.current)
    } else {
      void runSession()
    }
  }

  const cameraReady = cameraState === 'ready'
  const showStageOverlay = !demoMode && !cameraReady
  const currentFilterCss = filterCss(filterId)

  return (
    <div className="mx-auto max-w-md py-6">
      {/* header */}
      <div className="flex items-center justify-between gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={onExit}
          disabled={phase === 'running' || phase === 'developing'}
          className="gap-1 px-2 text-stone-500 hover:bg-rose-50 hover:text-rose-700"
        >
          <ChevronLeft className="size-4" aria-hidden />
          Leave
        </Button>
        <div className="flex flex-1 flex-col items-center">
          <p className="font-display text-sm font-semibold text-stone-800">
            {mode === 'solo'
              ? 'Solo booth'
              : mode === 'pass' && !roomCode
                ? 'Your part of the booth'
                : `Booth ${roomCode ?? ''}`}
          </p>
          {mode === 'couple' ? (
            <p className="flex items-center gap-1.5 text-xs text-stone-500">
              <span
                className={`inline-block size-1.5 rounded-full ${
                  partnerOnline ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              {partnerOnline
                ? `${partnerName ?? 'Your partner'} is here`
                : 'Partner offline — you can go solo'}
            </p>
          ) : mode === 'pass' ? (
            <p className="max-w-[16rem] truncate text-xs text-stone-500">
              {subtitle ??
                (partnerName
                  ? `${partnerName} finished their part — now you`
                  : 'Four poses, then share the booth')}
            </p>
          ) : null}
        </div>
        {mode === 'couple' ? (
          <div className="flex items-center gap-2">
            <Label htmlFor="preview-toggle" className="sr-only">
              Live partner preview
            </Label>
            {previewOn ? (
              <Video className="size-4 text-rose-500" aria-hidden />
            ) : (
              <VideoOff className="size-4 text-stone-400" aria-hidden />
            )}
            <Switch
              id="preview-toggle"
              checked={previewOn}
              onCheckedChange={setPreviewOn}
              disabled={phase === 'running'}
            />
          </div>
        ) : (
          <span className="w-14" />
        )}
      </div>

      {/* camera stage */}
      <div className="relative mt-4 aspect-[4/3] w-full overflow-hidden rounded-2xl bg-stone-900 shadow-xl shadow-rose-100">
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          aria-label="Your camera preview"
          className="size-full object-cover"
          style={{
            filter: currentFilterCss === 'none' ? undefined : currentFilterCss,
            transform: 'scaleX(-1)',
            opacity: demoMode || !cameraReady ? 0 : 1,
            transition: 'opacity 0.3s',
          }}
        />

        {demoMode && (
          <div className="absolute inset-0 bg-gradient-to-br from-rose-200 via-pink-200 to-orange-200">
            <div className="flex size-full flex-col items-center justify-center gap-2 text-rose-700">
              <Sparkles className="size-10" aria-hidden />
              <p className="font-display text-lg font-semibold">Demo mode</p>
              <p className="text-sm text-rose-600/80">Cute stand-in photos, same booth flow</p>
            </div>
          </div>
        )}

        {showStageOverlay && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-stone-900/95 px-6 text-center">
            {cameraState === 'requesting' ? (
              <>
                <Loader2 className="size-10 animate-spin text-rose-300" aria-hidden />
                <p className="text-sm text-stone-300">Waking up your camera…</p>
              </>
            ) : (
              <>
                <CameraOff className="size-10 text-rose-300" aria-hidden />
                <p className="max-w-xs text-sm text-stone-300">
                  {cameraState === 'denied'
                    ? 'Camera access was blocked. Allow it in your browser, or use demo photos.'
                    : 'No camera found on this device. You can still use demo photos.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setRetryToken((token) => token + 1)}
                    className="gap-1.5"
                  >
                    <RefreshCw className="size-4" aria-hidden />
                    Retry camera
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => toggleDemoMode(true)}
                    className="bg-rose-600 hover:bg-rose-700"
                  >
                    Use demo photos
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        {/* prompt + countdown */}
        <AnimatePresence>
          {phase === 'running' && (countdown !== null || activePrompt) && (
            <motion.div
              key="overlay"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 flex flex-col items-center justify-center bg-stone-950/35"
            >
              {activePrompt && (
                <motion.div
                  key={activePrompt}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="rounded-full bg-white/90 px-4 py-1.5 text-sm font-medium text-stone-800 shadow"
                >
                  {activePrompt}
                </motion.div>
              )}
              {countdown !== null && (
                <motion.div
                  key={countdown}
                  initial={{ scale: 1.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.6, opacity: 0 }}
                  transition={{ duration: 0.35, ease: 'easeOut' }}
                  className="font-display text-8xl font-bold text-white drop-shadow-lg"
                >
                  {countdown}
                </motion.div>
              )}
              {mode === 'couple' && countdown !== null && (
                <p className="mt-2 text-xs font-medium uppercase tracking-widest text-rose-200">
                  Same countdown on both phones
                </p>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* shutter flash */}
        <AnimatePresence>
          {flash && (
            <motion.div
              key="flash"
              initial={{ opacity: 0.95 }}
              animate={{ opacity: 0.6 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="absolute inset-0 bg-white"
            />
          )}
        </AnimatePresence>

        {/* captured photo pause */}
        <AnimatePresence>
          {capturedPreview && (
            <motion.div
              key={capturedPreview}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-stone-950/90 p-4"
            >
              { }
              <img
                src={capturedPreview}
                alt="Just captured"
                className="size-full rounded-xl object-contain"
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* partner live preview */}
        {mode === 'couple' && partnerOnline && previewOn && (
          <div className="absolute bottom-3 right-3">
            <div className="relative w-24 overflow-hidden rounded-xl border-2 border-white/90 bg-rose-100 shadow-lg sm:w-28">
              <div className="aspect-[4/3] w-full">
                { }
                <img
                  ref={pipRef}
                  alt={`Live preview of ${partnerName ?? 'your partner'}`}
                  className={`size-full object-cover transition-opacity duration-500 ${
                    pipLive ? 'opacity-100' : 'opacity-0'
                  }`}
                />
                {!pipLive && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-rose-500">
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                    <span className="text-[10px] font-medium">connecting…</span>
                  </div>
                )}
              </div>
              <span className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded-full bg-stone-950/60 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white">
                <span className="size-1 rounded-full bg-red-500" />
                live
              </span>
            </div>
          </div>
        )}

        {/* developing state */}
        {phase === 'developing' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-stone-950/85 px-6 text-center">
            <motion.div
              animate={{ rotate: [0, 12, -12, 0] }}
              transition={{ duration: 1.2, repeat: Infinity }}
            >
              <Heart className="size-10 fill-rose-500 text-rose-500" aria-hidden />
            </motion.div>
            <p className="font-display text-lg font-semibold text-white">Developing your film…</p>
            {mode === 'couple' && partnerOnline && (
              <p className="text-sm text-stone-300">Waiting for your partner&apos;s last photos…</p>
            )}
          </div>
        )}
      </div>

      {/* progress */}
      <div className="mt-4 flex items-start justify-center gap-6">
        <div>
          <p className="mb-1.5 text-center text-xs font-medium uppercase tracking-wide text-stone-400">
            You
          </p>
          <div className="flex gap-2">
            {Array.from({ length: SHOT_COUNT }).map((_, index) => (
              <PhotoSlot key={index} photo={photos[index]} label="your" />
            ))}
          </div>
        </div>
        {mode === 'couple' && (
          <div>
            <p className="mb-1.5 text-center text-xs font-medium uppercase tracking-wide text-stone-400">
              {partnerName ?? 'Partner'}
            </p>
            <div className="flex gap-2">
              {Array.from({ length: SHOT_COUNT }).map((_, index) => (
                <PhotoSlot key={index} photo={partnerPhotos[index]} label="partner" />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* filters */}
      <div className="mt-5">
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-stone-400">Filter</p>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {FILTERS.map((filter) => (
            <button
              key={filter.id}
              type="button"
              onClick={() => setFilterId(filter.id)}
              disabled={phase === 'running'}
              className={`shrink-0 rounded-full border px-4 py-1.5 text-sm font-medium transition-colors ${
                filterId === filter.id
                  ? 'border-rose-600 bg-rose-600 text-white'
                  : 'border-stone-200 bg-white text-stone-600 hover:border-rose-300 hover:text-rose-600'
              } ${phase === 'running' ? 'opacity-50' : ''}`}
              aria-pressed={filterId === filter.id}
            >
              {filter.name}
            </button>
          ))}
        </div>
      </div>

      {/* gap setting — configured before the capturing starts */}
      {phase === 'idle' && (
        <div className="mt-5 rounded-2xl border border-rose-100 bg-white/70 p-4">
          <GapControl gap={gapSeconds} onChange={changeGap} />
          {mode === 'couple' && partnerOnline && (
            <p className="mt-2 text-xs text-stone-400">
              Whoever taps start sets this pace on both phones.
            </p>
          )}
        </div>
      )}

      {/* demo toggle when camera IS available */}
      {cameraReady && phase === 'idle' && (
        <div className="mt-3 flex items-center justify-center gap-2 text-sm text-stone-500">
          <Switch
            id="demo-toggle"
            checked={demoMode}
            onCheckedChange={toggleDemoMode}
            aria-label="Toggle demo photos"
          />
          <Label htmlFor="demo-toggle" className="cursor-pointer text-sm font-normal">
            Use demo photos instead of my camera
          </Label>
        </div>
      )}

      {/* start */}
      <Button
        onClick={handleStart}
        disabled={!startEnabled}
        className="font-display mt-5 h-14 w-full rounded-2xl bg-rose-600 text-base font-semibold shadow-lg shadow-rose-200 hover:bg-rose-700"
      >
        {phase === 'idle' &&
          (mode === 'couple'
            ? partnerOnline
              ? 'Start for both of you'
              : 'Waiting for your partner…'
            : mode === 'pass'
              ? 'Start my part'
              : 'Start session')}
        {phase === 'running' && 'Say cheese…'}
        {phase === 'developing' && 'Developing…'}
      </Button>
      {mode === 'couple' && partnerOnline && phase === 'idle' && (
        <p className="mt-2 text-center text-xs text-stone-500">
          One tap starts the same {gapSeconds}-second countdown on both phones.
        </p>
      )}
      {mode === 'pass' && phase === 'idle' && (
        <p className="mt-2 text-center text-xs text-stone-500">
          Four poses with {gapSeconds}-second breathers — you&apos;ll get a link for your
          partner right after.
        </p>
      )}
    </div>
  )
}
