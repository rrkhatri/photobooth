'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { HeartHandshake } from 'lucide-react'
import { useToast } from '@/hooks/use-toast'
import { useBoothSocket } from '@/components/booth/use-booth-socket'
import { FloatingHearts } from '@/components/booth/hearts-bg'
import { HomeView } from '@/components/booth/home-view'
import { WaitingView } from '@/components/booth/waiting-view'
import { BoothView } from '@/components/booth/booth-view'
import { ResultView, type StripContext } from '@/components/booth/result-view'
import { GalleryView } from '@/components/booth/gallery-view'
import { DEFAULT_CAPTION_COUPLE, DEFAULT_CAPTION_SOLO, type BoothMode, type View } from '@/components/booth/types'

export default function BoothForTwoPage() {
  const [view, setView] = useState<View>('home')
  const [mode, setMode] = useState<BoothMode>('couple')
  const [myName, setMyName] = useState('')
  const [ownPhotos, setOwnPhotos] = useState<string[]>([])
  const [ownDone, setOwnDone] = useState(false)
  const [stripCtx, setStripCtx] = useState<StripContext | null>(null)
  const [round, setRound] = useState(0)
  const socket = useBoothSocket()
  const { toast } = useToast()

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

  const handleJoin = async (code: string, name: string) => {
    setMyName(name)
    const result = await socket.joinRoom(code, name)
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

  const handleBoothComplete = (photos: string[]) => {
    setOwnPhotos(photos)
    setOwnDone(true)
  }

  const finishStrip = (ctx: StripContext) => {
    setStripCtx(ctx)
    setOwnDone(false)
    setOwnPhotos([])
    setView('result')
  }

  /* Wait for partner photos once my own session is done.
     Every transition is scheduled in a timer so the effect itself never
     calls setState synchronously (react-hooks/set-state-in-effect). */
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
    })

    const finishSoloFallback = () => {
      toast({
        title: 'Partner photos missing',
        description: 'We saved your side as a solo strip instead.',
      })
      finishStrip(buildSoloFallback())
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
          }),
        50,
      )
      return () => clearTimeout(timer)
    }

    const delay = socket.partnerOnline ? 22000 : 1800
    const timer = setTimeout(finishSoloFallback, delay)
    return () => clearTimeout(timer)
     
  }, [ownDone, view, mode, socket.coupleData, socket.partnerOnline])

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
                onCreate={handleCreate}
                onJoin={handleJoin}
                onSolo={handleSolo}
                onGallery={() => setView('gallery')}
              />
            )}

            {view === 'waiting' && socket.roomCode && (
              <WaitingView code={socket.roomCode} connected={socket.connected} onExit={handleBoothExit} />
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
                partnerPhotos={socket.partnerPhotos}
                socket={boothSocketApi}
                onComplete={handleBoothComplete}
                onExit={handleBoothExit}
              />
            )}

            {view === 'result' && stripCtx && (
              <ResultView
                ctx={stripCtx}
                onNewRound={mode === 'couple' && socket.partnerOnline ? handleNewRound : undefined}
                onExit={handleEndSession}
              />
            )}

            {view === 'gallery' && <GalleryView onBack={resetToHome} />}
          </motion.div>
        </AnimatePresence>
      </main>

      <footer className="relative z-10 mt-auto border-t border-rose-100/70 bg-white/70 backdrop-blur">
        <div className="mx-auto max-w-5xl px-4 py-4 text-center text-xs text-stone-500">
          Booth for Two — made with love for the miles in between
        </div>
      </footer>
    </div>
  )
}
