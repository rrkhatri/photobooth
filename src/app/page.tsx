'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import { useToast } from '@/hooks/use-toast'
import { BoothShell } from '@/components/booth/booth-shell'
import { useBoothSocket } from '@/components/booth/use-booth-socket'
import { HomeView } from '@/components/booth/home-view'
import { WaitingView } from '@/components/booth/waiting-view'
import { BoothView } from '@/components/booth/booth-view'
import { ResultView, type StripContext } from '@/components/booth/result-view'
import { ShareView } from '@/components/booth/share-view'
import { confirmSessionReady } from '@/components/booth/ack'
import {
  DEFAULT_CAPTION_COUPLE,
  DEFAULT_CAPTION_SOLO,
  passMarkerKey,
  type BoothMode,
  type PassSession,
  type PhotoShapeId,
  type View,
} from '@/components/booth/types'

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

export default function BoothForTwoPage() {
  const [view, setView] = useState<View>('home')
  const [mode, setMode] = useState<BoothMode>('couple')
  const [myName, setMyName] = useState('')
  const [ownPhotos, setOwnPhotos] = useState<string[]>([])
  const [ownGap, setOwnGap] = useState(5)
  const [ownShots, setOwnShots] = useState(4)
  const [ownShape, setOwnShape] = useState<PhotoShapeId>('landscape')
  const [ownDone, setOwnDone] = useState(false)
  const [stripCtx, setStripCtx] = useState<StripContext | null>(null)
  const [round, setRound] = useState(0)
  const [passShare, setPassShare] = useState<{ code: string; myName: string } | null>(null)
  const socket = useBoothSocket()
  const { toast } = useToast()
  const router = useRouter()

  const viewRef = useRef(view)
  useEffect(() => {
    viewRef.current = view
  }, [view])

  function resetToHome() {
    setView('home')
    setMode('couple')
    setOwnPhotos([])
    setOwnDone(false)
    setStripCtx(null)
    setPassShare(null)
  }

  useEffect(() => {
    socket.setHandlers({
      onPartnerJoined: () => {
        if (viewRef.current === 'waiting') setView('booth')
        toast({
          title: 'Your person is here',
          description: 'The booth is ready — start whenever you both are.',
        })
      },
      onPartnerLeft: () => {
        toast({
          title: 'Partner left the booth',
          description: 'No stress — your session can still finish solo.',
        })
      },
      onSessionBegin: () => {
        // Partner started a new round while we are still admiring the strip:
        // jump straight back into the booth so nobody misses a shot.
        if (viewRef.current === 'result') {
          setOwnPhotos([])
          setOwnDone(false)
          setStripCtx(null)
          setRound((value) => value + 1)
          setView('booth')
        }
      },
      onDisconnected: () => {
        if (viewRef.current === 'waiting' || viewRef.current === 'booth') {
          toast({
            title: 'Lost connection to the booth',
            description: 'Please open a new booth with your partner.',
            variant: 'destructive',
          })
          resetToHome()
        }
      },
    })
  }, [])

  /* ---------- flows ---------- */

  const handleCreate = async (name: string) => {
    setMyName(name)
    const result = await socket.createRoom(name)
    if (result.ok && result.roomCode) {
      setMode('couple')
      setView('waiting')
    } else {
      toast({
        title: 'Could not open a booth',
        description: result.error ?? 'Something went wrong — please try again.',
        variant: 'destructive',
      })
    }
  }

  const handleJoin = async (code: string, name: string, token: string) => {
    setMyName(name)
    const result = await socket.joinRoom(code, name, token)
    if (result.ok) {
      setMode('couple')
      setView('booth')
      toast({
        title: `You are in with ${result.partnerName ?? 'your partner'}`,
        description: 'Start the booth when you are both ready.',
      })
    } else {
      toast({
        title: 'Could not join',
        description: result.error ?? 'Something went wrong — please try again.',
        variant: 'destructive',
      })
    }
  }

  const handleSolo = () => {
    setMode('solo')
    setView('booth')
  }

  const handlePassStart = (name: string) => {
    setMyName(name)
    setMode('pass')
    setRound((value) => value + 1)
    setView('booth')
  }

  const handleBoothComplete = (photos: string[], gapSeconds: number, shotCount: number, photoShape: PhotoShapeId) => {
    setOwnPhotos(photos)
    setOwnGap(gapSeconds)
    setOwnShots(shotCount)
    setOwnShape(photoShape)
    setOwnDone(true)
  }

  const finishStrip = (ctx: StripContext) => {
    setStripCtx(ctx)
    setOwnDone(false)
    setOwnPhotos([])
    setView('result')
  }

  /* Wait for the partner photos once my own session is done, or — in pass
     mode — save my part and show the share link. Every transition is
     scheduled in a timer so the effect itself never calls setState
     synchronously (react-hooks/set-state-in-effect). */
  useEffect(() => {
    if (!ownDone || view !== 'booth') return

    const buildSoloFallback = (): StripContext => ({
      mode: 'solo',
      nameA: myName || 'Me',
      nameB: null,
      photosA: ownPhotos,
      photosB: null,
      caption: DEFAULT_CAPTION_SOLO,
      date: new Date(),
      roomCode: socket.roomCode ?? 'SOLO',
      photoShape: ownShape,
    })

    const finishSoloFallback = () => {
      toast({
        title: 'Partner photos missing',
        description: 'We saved your side as a solo strip instead.',
      })
      finishStrip(buildSoloFallback())
    }

    /* pass mode: save this part and hand over the share link */
    if (mode === 'pass') {
      let cancelled = false
      const timer = setTimeout(() => {
        void (async () => {
          const response = await postJsonRetry('/api/sessions', {
            name: myName,
            photos: ownPhotos,
            gapSeconds: ownGap,
            shotCount: ownShots,
            photoShape: ownShape,
          })
          if (cancelled) return
          if (response && response.ok) {
            const data = (await response.json()) as { code: string }
            try {
              localStorage.setItem(passMarkerKey(data.code), '1')
            } catch {
              /* ignore */
            }
            setPassShare({ code: data.code, myName })
            setView('share')
          } else {
            toast({
              title: 'Could not save your booth',
              description: 'Check your connection and try the booth again.',
              variant: 'destructive',
            })
            resetToHome()
          }
        })()
      }, 900)
      return () => {
        cancelled = true
        clearTimeout(timer)
      }
    }

    if (mode === 'solo') {
      const timer = setTimeout(() => finishStrip(buildSoloFallback()), 900)
      return () => clearTimeout(timer)
    }

    const couple = socket.coupleData
    if (couple) {
      const timer = setTimeout(
        () =>
          finishStrip({
            mode: 'couple',
            nameA: couple.a.name || 'Partner 1',
            nameB: couple.b.name || 'Partner 2',
            photosA: couple.a.photos,
            photosB: couple.b.photos,
            caption: DEFAULT_CAPTION_COUPLE,
            date: new Date(),
            roomCode: socket.roomCode ?? '',
            photoShape: socket.sessionPhotoShape,
          }),
        50,
      )
      return () => clearTimeout(timer)
    }

    const delay = socket.partnerOnline ? 22000 : 1800
    const timer = setTimeout(finishSoloFallback, delay)
    return () => clearTimeout(timer)
  }, [ownDone, view, mode, socket.coupleData, socket.partnerOnline, ownPhotos, ownGap, ownShots, ownShape, myName, socket.roomCode, socket.sessionPhotoShape])

  /* The moment the partner finishes their part of a pass-the-booth session,
     the strip develops right here. Confirming readiness (once both devices
     have the strip) starts the server-side expiry countdown. */
  function handlePassSessionComplete(data: PassSession) {
    if (data.status === 'expired') {
      toast({
        title: 'This booth has expired',
        description: 'The photos were removed a while after both of you saw the strip.',
        variant: 'destructive',
      })
      resetToHome()
      return
    }
    if (data.status !== 'complete') return
    confirmSessionReady(data.code, 'a')
    finishStrip({
      mode: 'couple',
      nameA: data.nameA || 'Partner 1',
      nameB: data.nameB || 'Partner 2',
      photosA: data.photosA,
      photosB: data.photosB,
      caption: DEFAULT_CAPTION_COUPLE,
      date: new Date(data.completedAt),
      roomCode: data.code,
      photoShape: data.photoShape,
    })
  }

  const handleNewRound = () => {
    setOwnPhotos([])
    setOwnDone(false)
    setStripCtx(null)
    socket.resetSession()
    setRound((value) => value + 1)
    setView('booth')
  }

  const handleEndSession = () => {
    socket.leaveRoom()
    resetToHome()
  }

  const handleBoothExit = () => {
    if (mode === 'couple') socket.leaveRoom()
    resetToHome()
  }

  /* stable api object for BoothView effects */
  const boothSocketApi = useMemo(
    () => ({
      startSession: socket.startSession,
      sendPhoto: socket.sendPhoto,
      sendComplete: socket.sendComplete,
      sendPreviewFrame: socket.sendPreviewFrame,
      setFrameHandler: socket.setFrameHandler,
    }),
    [
      socket.startSession,
      socket.sendPhoto,
      socket.sendComplete,
      socket.sendPreviewFrame,
      socket.setFrameHandler,
    ],
  )

  return (
    <BoothShell>
      <AnimatePresence mode="wait">
        <motion.div
          key={view}
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.25, ease: 'easeOut' }}
        >
          {view === 'home' && (
            <HomeView
              defaultName={myName}
              onPassStart={handlePassStart}
              onOpenCode={(code) => router.push(`/booth/${code}`)}
              onCreate={handleCreate}
              onJoin={handleJoin}
              onSolo={handleSolo}
            />
          )}

          {view === 'waiting' && socket.roomCode && (
            <WaitingView
              code={socket.roomCode}
              joinToken={socket.joinToken}
              connected={socket.connected}
              onExit={handleBoothExit}
            />
          )}

          {view === 'booth' && (
            <BoothView
              key={round}
              mode={mode}
              myName={myName}
              roomCode={socket.roomCode}
              partnerName={socket.partnerName}
              partnerOnline={socket.partnerOnline}
              sessionRunning={socket.sessionRunning}
              sessionGap={socket.sessionGap}
              sessionShotCount={socket.sessionShotCount}
              sessionPhotoShape={socket.sessionPhotoShape}
              partnerPhotos={socket.partnerPhotos}
              socket={boothSocketApi}
              onComplete={handleBoothComplete}
              onExit={handleBoothExit}
            />
          )}

          {view === 'share' && passShare && (
            <ShareView
              code={passShare.code}
              onSessionComplete={handlePassSessionComplete}
              onExit={resetToHome}
            />
          )}

          {view === 'result' && stripCtx && (
            <ResultView
              ctx={stripCtx}
              onNewRound={mode === 'couple' && socket.partnerOnline ? handleNewRound : undefined}
              onExit={handleEndSession}
            />
          )}
        </motion.div>
      </AnimatePresence>
    </BoothShell>
  )
}
