'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { CameraOff, ChevronLeft, Dices, Heart, Loader2, RefreshCw, Sparkles, Video, VideoOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import {
  DEFAULT_FILTER_INTENSITY,
  DEFAULT_GAP_SECONDS,
  DEFAULT_PHOTO_SHAPE,
  DEFAULT_SHOT_COUNT,
  FILTERS,
  FILTER_INTENSITY_STORAGE_KEY,
  FILTER_STORAGE_KEY,
  GAP_STORAGE_KEY,
  MAX_FILTER_INTENSITY,
  PHOTO_SHAPE_STORAGE_KEY,
  SHOT_COUNT_STORAGE_KEY,
  clampGapSeconds,
  clampShotCount,
  filterCss,
  isLayoutOption,
  isPhotoShapeId,
  photoShapeCss,
  posePromptFor,
  randomFilterId,
  type BoothMode,
  type LayoutOption,
  type PhotoShapeId,
} from './types'
import { renderDemoPhoto } from './demo'
import { playShutter, playTick } from './audio'
import { GapControl } from './gap-control'
import { LayoutControl } from './layout-control'
import { ShapeControl } from './shape-control'

export interface BoothSocketApi {
  startSession: (gapSeconds: number, shotCount?: number, photoShape?: PhotoShapeId) => void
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
  /** shot count broadcast by the partner who started (live mode) */
  sessionShotCount?: number | null
  /** photo shape broadcast by the partner who started (live mode) — both
      sides capture in this shape, the follower gets no choice of their own */
  sessionPhotoShape?: PhotoShapeId | null
  /** fixed shot count — pass mode: the creator already picked this layout */
  lockedShotCount?: number | null
  /** fixed photo shape — pass mode: the creator already picked it, the
      partner's photos are taken in the same shape (no picker for them) */
  lockedPhotoShape?: PhotoShapeId | null
  /** prefill the pace setting — pass mode uses the creator's chosen gap */
  initialGap?: number
  /** custom header subtitle (pass mode) */
  subtitle?: string | null
  socket: BoothSocketApi
  onComplete: (photos: string[], gapSeconds: number, shotCount: number, photoShape: PhotoShapeId) => void
  onExit: () => void
}

type CameraState = 'requesting' | 'ready' | 'denied' | 'unavailable'
type Phase = 'idle' | 'running' | 'developing'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function readStoredNumber(key: string): number | null {
  try {
    const stored = localStorage.getItem(key)
    if (stored !== null) {
      const value = Number(stored)
      if (Number.isFinite(value)) return value
    }
  } catch {
    /* private mode etc. — not important */
  }
  return null
}

/* ---------- photo shape: capture + preview crops ---------- */

/** Capture canvas per shape — big enough for prints, small enough to relay. */
const CAPTURE_SIZES: Record<PhotoShapeId, { w: number; h: number }> = {
  portrait: { w: 540, h: 720 },
  landscape: { w: 720, h: 540 },
  square: { w: 640, h: 640 },
}

/** Live-preview frame canvas per shape — tiny JPEGs for the socket. */
const PREVIEW_SIZES: Record<PhotoShapeId, { w: number; h: number }> = {
  portrait: { w: 120, h: 160 },
  landscape: { w: 160, h: 120 },
  square: { w: 128, h: 128 },
}

/** Center-crop rect of a video frame to a target w/h ratio (like object-cover). */
function centerCropRect(vw: number, vh: number, target: number) {
  const src = vw / vh
  if (src > target) {
    const sw = vh * target
    return { sx: (vw - sw) / 2, sy: 0, sw, sh: vh }
  }
  const sh = vw / target
  return { sx: 0, sy: (vh - sh) / 2, sw: vw, sh }
}

function PhotoSlot({ photo, label, ratioCss }: { photo?: string; label: string; ratioCss: string }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <div
        className={`w-16 overflow-hidden rounded-lg border sm:w-[4.5rem] ${
          photo ? 'border-rose-300 bg-white' : 'border-dashed border-stone-300 bg-stone-100'
        }`}
        style={{ aspectRatio: ratioCss }}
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
  sessionShotCount,
  sessionPhotoShape,
  lockedShotCount,
  lockedPhotoShape,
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
  const filterIntensityRef = useRef(1)
  const demoModeRef = useRef(false)
  const sessionStartedRef = useRef(false)
  const lastFrameAtRef = useRef(0)

  const [cameraState, setCameraState] = useState<CameraState>('requesting')
  const [demoMode, setDemoMode] = useState(false)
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
  const [filterIntensity, setFilterIntensity] = useState(DEFAULT_FILTER_INTENSITY)
  const [phase, setPhase] = useState<Phase>('idle')
  const [countdown, setCountdown] = useState<number | null>(null)
  const [activePrompt, setActivePrompt] = useState<string | null>(null)
  const [flash, setFlash] = useState(false)
  const [capturedPreview, setCapturedPreview] = useState<string | null>(null)
  const [capturedVibe, setCapturedVibe] = useState<string | null>(null)
  const [vibeIndex, setVibeIndex] = useState<number | null>(null)
  const [photos, setPhotos] = useState<string[]>([])
  const [previewOn, setPreviewOn] = useState(true)
  const [pipLive, setPipLive] = useState(false)
  /* Seconds between shots — configured before the capturing starts.
     Prefilled from the session (pass mode) or the last used value, default 5s. */
  const [gapSeconds, setGapSeconds] = useState(() =>
    initialGap ? clampGapSeconds(initialGap) : DEFAULT_GAP_SECONDS,
  )
  /* Photos per strip: 2, 4, 6 or 8. In pass mode the layout is locked to
     whatever the creator picked; otherwise it's a free choice, remembered
     from the last session, defaulting to the classic 4. */
  const [shots, setShots] = useState<LayoutOption>(() =>
    lockedShotCount && isLayoutOption(lockedShotCount) ? lockedShotCount : DEFAULT_SHOT_COUNT,
  )
  /* The shape of every photo in this strip — portrait, landscape or square.
     In pass mode it is locked to whatever the creator picked (the partner
     gets no choice); in live couple mode whoever taps start picks for both. */
  const [shape, setShape] = useState<PhotoShapeId>(() =>
    lockedPhotoShape && isPhotoShapeId(lockedPhotoShape) ? lockedPhotoShape : DEFAULT_PHOTO_SHAPE,
  )

  /* Restore the last-used demo/filter/pace/layout settings after mount —
     reading localStorage during render makes server HTML and client HTML
     disagree (hydration mismatch). Runs long before a session can start. */
  useEffect(() => {
    try {
      if (localStorage.getItem('booth-demo-mode') === '1') setDemoMode(true)
      const storedFilter = localStorage.getItem(FILTER_STORAGE_KEY)
      if (storedFilter && FILTERS.some((f) => f.id === storedFilter)) setFilterId(storedFilter)
    } catch {
      /* private mode etc. — not important */
    }
    const storedIntensity = readStoredNumber(FILTER_INTENSITY_STORAGE_KEY)
    if (storedIntensity !== null) {
      setFilterIntensity(Math.min(MAX_FILTER_INTENSITY, Math.max(0, storedIntensity)))
    }
    if (!initialGap) {
      const stored = readStoredNumber(GAP_STORAGE_KEY)
      if (stored !== null) setGapSeconds(clampGapSeconds(stored))
    }
    if (!(lockedShotCount && isLayoutOption(lockedShotCount))) {
      const stored = readStoredNumber(SHOT_COUNT_STORAGE_KEY)
      if (stored !== null) setShots(clampShotCount(stored))
    }
    if (!(lockedPhotoShape && isPhotoShapeId(lockedPhotoShape))) {
      try {
        const storedShape = localStorage.getItem(PHOTO_SHAPE_STORAGE_KEY)
        if (storedShape && isPhotoShapeId(storedShape)) setShape(storedShape)
      } catch {
        /* private mode etc. — not important */
      }
    }
  }, [initialGap, lockedShotCount, lockedPhotoShape])

  filterIdRef.current = filterId
  filterIntensityRef.current = filterIntensity
  demoModeRef.current = demoMode
  const gapRef = useRef(gapSeconds)
  gapRef.current = gapSeconds
  const shotsRef = useRef(shots)
  shotsRef.current = shots
  const shapeRef = useRef(shape)
  shapeRef.current = shape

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

  const changeShots = (value: LayoutOption) => {
    setShots(value)
    shotsRef.current = value
    try {
      localStorage.setItem(SHOT_COUNT_STORAGE_KEY, String(value))
    } catch {
      /* ignore */
    }
  }

  const changeShape = (value: PhotoShapeId) => {
    setShape(value)
    shapeRef.current = value
    try {
      localStorage.setItem(PHOTO_SHAPE_STORAGE_KEY, value)
    } catch {
      /* ignore */
    }
  }

  const selectFilter = (id: string) => {
    setFilterId(id)
    try {
      localStorage.setItem(FILTER_STORAGE_KEY, id)
    } catch {
      /* ignore */
    }
  }

  const shuffleFilter = () => {
    selectFilter(randomFilterId(filterId))
  }

  const changeIntensity = (value: number) => {
    const clamped = Math.min(MAX_FILTER_INTENSITY, Math.max(0, value))
    setFilterIntensity(clamped)
    filterIntensityRef.current = clamped
    try {
      localStorage.setItem(FILTER_INTENSITY_STORAGE_KEY, String(clamped))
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
    const { w, h } = CAPTURE_SIZES[shapeRef.current]
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.save()
    // mirror like a selfie preview
    ctx.translate(canvas.width, 0)
    ctx.scale(-1, 1)
    // center-crop the video to the session's photo shape
    const crop = centerCropRect(video.videoWidth, video.videoHeight, w / h)
    const css = filterCss(filterIdRef.current, filterIntensityRef.current)
    if (css && css !== 'none') ctx.filter = css
    ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, w, h)
    ctx.restore()
    return canvas.toDataURL('image/jpeg', 0.85)
  }

  const runSession = useCallback(async () => {
    if (runningRef.current) return
    runningRef.current = true
    setPhase('running')
    setPhotos([])
    setCapturedPreview(null)
    setCapturedVibe(null)
    try {
      const gap = gapRef.current
      const shotCount = shotsRef.current
      const captured: string[] = []
      for (let i = 0; i < shotCount; i++) {
        setActivePrompt(posePromptFor(i))
        setVibeIndex(i)
        setCapturedPreview(null)
        setCapturedVibe(null)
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
          ? await renderDemoPhoto(i, shapeRef.current)
          : (capturePhoto() ?? (await renderDemoPhoto(i, shapeRef.current)))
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
        // in pass mode, keep their matching shot next to yours for a compare
        setCapturedVibe(partnerPhotos[i] ?? null)
        await sleep(1250)
        if (!runningRef.current) return
      }
      setCapturedPreview(null)
      setCapturedVibe(null)
      setVibeIndex(null)
      setActivePrompt(null)
      if (mode === 'couple') socket.sendComplete()
      setPhase('developing')
      onComplete(captured, gap, shotCount, shapeRef.current)
    } finally {
      runningRef.current = false
    }
  }, [mode, socket, onComplete, partnerPhotos])

  const runSessionRef = useRef(runSession)
  useEffect(() => {
    runSessionRef.current = runSession
  }, [runSession])

  useEffect(() => {
    if (sessionRunning && !sessionStartedRef.current) {
      sessionStartedRef.current = true
      // our partner started on their phone — run at their broadcast pace + layout + shape
      if (typeof sessionGap === 'number' && sessionGap >= 1) {
        setGapSeconds(sessionGap)
        gapRef.current = sessionGap
      }
      if (typeof sessionShotCount === 'number' && isLayoutOption(sessionShotCount)) {
        setShots(sessionShotCount)
        shotsRef.current = sessionShotCount
      }
      if (sessionPhotoShape && isPhotoShapeId(sessionPhotoShape)) {
        setShape(sessionPhotoShape)
        shapeRef.current = sessionPhotoShape
      }
      void runSessionRef.current()
    }
    if (!sessionRunning) {
      sessionStartedRef.current = false
    }
  }, [sessionRunning, sessionGap, sessionShotCount, sessionPhotoShape])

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
    const { w, h } = PREVIEW_SIZES[shape]
    const previewCanvas = document.createElement('canvas')
    previewCanvas.width = w
    previewCanvas.height = h
    const ctx = previewCanvas.getContext('2d')
    if (!ctx) return
    const interval = setInterval(() => {
      const video = videoRef.current
      if (!video || video.readyState < 2 || !video.videoWidth) return
      ctx.save()
      ctx.translate(w, 0)
      ctx.scale(-1, 1)
      const crop = centerCropRect(video.videoWidth, video.videoHeight, w / h)
      ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, w, h)
      ctx.restore()
      socket.sendPreviewFrame(previewCanvas.toDataURL('image/jpeg', 0.4))
    }, 220)
    return () => clearInterval(interval)
  }, [mode, previewOn, cameraState, partnerOnline, shape, socket])

  const startEnabled =
    phase === 'idle' &&
    (demoMode || cameraState === 'ready') &&
    (mode !== 'couple' || partnerOnline)

  const handleStart = () => {
    if (!startEnabled) return
    if (mode === 'couple') {
      // tapping start broadcasts this pace + layout + shape to both phones
      socket.startSession(gapRef.current, shotsRef.current, shapeRef.current)
    } else {
      void runSession()
    }
  }

  const cameraReady = cameraState === 'ready'
  const showStageOverlay = !demoMode && !cameraReady
  const currentFilterCss = filterCss(filterId, filterIntensity)
  const vibePhoto =
    mode === 'pass' && vibeIndex !== null ? (partnerPhotos[vibeIndex] ?? null) : null
  const hasVibePhotos = mode === 'pass' && partnerPhotos.some(Boolean)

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
                  : `${shots} poses, then share the booth`)}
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
      <div
        className="relative mt-4 w-full overflow-hidden rounded-2xl bg-stone-900 shadow-xl shadow-rose-100"
        style={{ aspectRatio: photoShapeCss(shape) }}
      >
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

        {/* their vibe — the creator's matching shot, visible while you pose */}
        <AnimatePresence>
          {vibePhoto && phase === 'running' && (
            <motion.div
              key={vibePhoto}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              className="absolute bottom-3 left-3"
            >
              <div className="relative w-24 overflow-hidden rounded-xl border-2 border-white/90 bg-rose-100 shadow-lg sm:w-28">
                <div className="w-full" style={{ aspectRatio: photoShapeCss(shape) }}>
                  <img
                    src={vibePhoto}
                    alt={`${partnerName ?? 'Your partner'}'s pose for this shot`}
                    className="size-full object-cover"
                  />
                </div>
                <span className="absolute left-1.5 top-1.5 rounded-full bg-stone-950/60 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white">
                  match {partnerName ?? 'them'}
                </span>
              </div>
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

        {/* captured photo pause — with their matching shot for a quick compare */}
        <AnimatePresence>
          {capturedPreview && (
            <motion.div
              key={capturedPreview}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-stone-950/90 p-4"
            >
              <img
                src={capturedPreview}
                alt="Just captured"
                className="size-full rounded-xl object-contain"
              />
              {capturedVibe && (
                <div className="absolute right-4 top-4 w-20 overflow-hidden rounded-lg border-2 border-white/80 shadow-lg sm:w-24">
                  <div className="w-full" style={{ aspectRatio: photoShapeCss(shape) }}>
                    <img
                      src={capturedVibe}
                      alt={`${partnerName ?? 'Your partner'}'s matching shot`}
                      className="size-full object-cover"
                    />
                  </div>
                  <span className="block bg-stone-950/70 py-0.5 text-center text-[9px] font-semibold uppercase tracking-wide text-white">
                    theirs
                  </span>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* partner live preview */}
        {mode === 'couple' && partnerOnline && previewOn && (
          <div className="absolute bottom-3 right-3">
            <div className="relative w-24 overflow-hidden rounded-xl border-2 border-white/90 bg-rose-100 shadow-lg sm:w-28">
              <div className="w-full" style={{ aspectRatio: photoShapeCss(shape) }}>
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

      {/* progress — your shots, plus the creator's vibe rail in pass mode */}
      <div className="mt-4 flex items-start justify-center gap-6">
        <div>
          <p className="mb-1.5 text-center text-xs font-medium uppercase tracking-wide text-stone-400">
            You
          </p>
          <div className="flex gap-2">
            {Array.from({ length: shots }).map((_, index) => (
              <PhotoSlot key={index} photo={photos[index]} label="your" ratioCss={photoShapeCss(shape)} />
            ))}
          </div>
        </div>
        {(mode === 'couple' || hasVibePhotos) && (
          <div>
            <p className="mb-1.5 text-center text-xs font-medium uppercase tracking-wide text-stone-400">
              {mode === 'pass'
                ? `${partnerName ?? 'Partner'} · their vibe`
                : partnerName ?? 'Partner'}
            </p>
            <div className="flex gap-2">
              {Array.from({ length: shots }).map((_, index) => (
                <PhotoSlot
                  key={index}
                  photo={partnerPhotos[index]}
                  label="partner"
                  ratioCss={photoShapeCss(shape)}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* filters */}
      <div className="mt-5">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs font-medium uppercase tracking-wide text-stone-400">Filter</p>
          <button
            type="button"
            onClick={shuffleFilter}
            disabled={phase === 'running'}
            className="flex items-center gap-1 rounded-full border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-600 transition-colors hover:border-rose-300 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Dices className="size-3.5" aria-hidden />
            Surprise me
          </button>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {FILTERS.map((filter) => (
            <button
              key={filter.id}
              type="button"
              onClick={() => selectFilter(filter.id)}
              disabled={phase === 'running'}
              className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${
                filterId === filter.id
                  ? 'border-rose-600 bg-rose-600 text-white'
                  : 'border-stone-200 bg-white text-stone-600 hover:border-rose-300 hover:text-rose-600'
              } ${phase === 'running' ? 'opacity-50' : ''}`}
              aria-pressed={filterId === filter.id}
            >
              <span
                className="size-3.5 shrink-0 rounded-full border border-black/10"
                style={{ background: filter.swatch }}
                aria-hidden
              />
              {filter.name}
            </button>
          ))}
        </div>
        {filterId !== 'original' && (
          <div className="mt-2.5 flex items-center gap-3 rounded-xl border border-rose-100 bg-white/70 px-3 py-2">
            <span className="shrink-0 text-xs font-medium text-stone-500">Strength</span>
            <Slider
              value={[filterIntensity]}
              min={0}
              max={1.3}
              step={0.05}
              onValueChange={(value) => changeIntensity(value[0] ?? 1)}
              disabled={phase === 'running'}
              aria-label="Filter strength"
              className="flex-1"
            />
            <span className="w-10 shrink-0 text-right text-xs font-semibold tabular-nums text-stone-600">
              {Math.round(filterIntensity * 100)}%
            </span>
          </div>
        )}
      </div>

      {/* session settings — configured before the capturing starts */}
      {phase === 'idle' && (
        <div className="mt-5 space-y-4 rounded-2xl border border-rose-100 bg-white/70 p-4">
          <LayoutControl
            value={shots}
            onChange={changeShots}
            locked={!!lockedShotCount}
            hint={
              lockedShotCount
                ? undefined
                : mode === 'couple' && partnerOnline
                  ? 'Whoever taps start sets the layout on both phones.'
                  : undefined
            }
          />
          <ShapeControl
            value={shape}
            onChange={changeShape}
            locked={!!lockedPhotoShape}
            hint={
              lockedPhotoShape
                ? `The same shape ${partnerName ?? 'your partner'} picked — both halves of the strip match.`
                : mode === 'couple' && partnerOnline
                  ? 'Whoever taps start sets the shape on both phones.'
                  : mode === 'pass'
                    ? 'Your partner poses into this same shape — no choice needed on their side.'
                    : 'Portrait, landscape or square — every photo in this strip takes the shape.'
            }
          />
          <GapControl gap={gapSeconds} onChange={changeGap} />
          {mode === 'couple' && partnerOnline && (
            <p className="text-xs text-stone-400">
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
          One tap starts the same {gapSeconds}-second countdown on both phones — {shots}{' '}
          poses each.
        </p>
      )}
      {mode === 'pass' && phase === 'idle' && (
        <p className="mt-2 text-center text-xs text-stone-500">
          {shots} poses with {gapSeconds}-second breathers —{' '}
          {hasVibePhotos
            ? `${partnerName ?? 'your partner'}'s photos stay on screen so you can match their vibe.`
            : "you'll get a link for your partner right after."}
        </p>
      )}
    </div>
  )
}
