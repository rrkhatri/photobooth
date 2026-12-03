'use client'

import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Camera, HeartHandshake, Images, KeyRound, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface HomeViewProps {
  defaultName: string
  onCreate: (name: string) => Promise<void>
  onJoin: (code: string, name: string) => Promise<void>
  onSolo: () => void
  onGallery: () => void
}

type Panel = 'create' | 'join' | null

const STEPS = [
  { title: 'One of you opens a booth', detail: 'and gets a 4-letter code' },
  { title: 'The other joins with the code', detail: 'from anywhere in the world' },
  { title: 'Pose at the same moment', detail: 'and keep one strip, together' },
]

export function HomeView({ defaultName, onCreate, onJoin, onSolo, onGallery }: HomeViewProps) {
  const [panel, setPanel] = useState<Panel>(null)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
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

  const rememberName = (value: string) => {
    try {
      localStorage.setItem('booth-for-two-name', value)
    } catch {
      /* ignore */
    }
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
    if (!name.trim() || code.trim().length < 4 || busy) return
    setBusy(true)
    rememberName(name.trim())
    try {
      await onJoin(code.trim().toUpperCase(), name.trim())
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
          A photobooth for long-distance love. Sync a session with your person,
          pose at the same moment, and keep the strip you made together.
        </p>
      </div>

      <div className="mx-auto mt-8 grid max-w-3xl gap-4 sm:grid-cols-2">
        {/* Create */}
        <button
          type="button"
          onClick={() => setPanel(panel === 'create' ? null : 'create')}
          aria-expanded={panel === 'create'}
          className={`rounded-2xl border p-5 text-left transition-all hover:-translate-y-0.5 hover:shadow-lg ${
            panel === 'create'
              ? 'border-rose-300 bg-rose-50/80 shadow-md shadow-rose-100'
              : 'border-rose-100 bg-white shadow-sm'
          }`}
        >
          <span className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-rose-100 text-rose-600">
              <HeartHandshake className="size-5" aria-hidden />
            </span>
            <span>
              <span className="block font-semibold text-stone-900">Create a booth</span>
              <span className="block text-sm text-stone-500">
                Get a code, share it with your person
              </span>
            </span>
          </span>
        </button>

        {/* Join */}
        <button
          type="button"
          onClick={() => setPanel(panel === 'join' ? null : 'join')}
          aria-expanded={panel === 'join'}
          className={`rounded-2xl border p-5 text-left transition-all hover:-translate-y-0.5 hover:shadow-lg ${
            panel === 'join'
              ? 'border-rose-300 bg-rose-50/80 shadow-md shadow-rose-100'
              : 'border-rose-100 bg-white shadow-sm'
          }`}
        >
          <span className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-amber-100 text-amber-600">
              <KeyRound className="size-5" aria-hidden />
            </span>
            <span>
              <span className="block font-semibold text-stone-900">Join a booth</span>
              <span className="block text-sm text-stone-500">
                Your partner is waiting with a code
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
                Just you, four poses, one cute strip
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
              {panel === 'create' ? (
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
                    You will get a 4-letter code to share with your partner.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <Label htmlFor="booth-code">Booth code</Label>
                      <Input
                        id="booth-code"
                        value={code}
                        onChange={(event) =>
                          setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                        }
                        placeholder="ABCD"
                        maxLength={4}
                        className="text-center font-mono text-lg font-semibold tracking-[0.35em]"
                        inputMode="text"
                        autoCapitalize="characters"
                      />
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
                  </div>
                  <Button
                    onClick={() => void handleJoin()}
                    disabled={!name.trim() || code.trim().length < 4 || busy}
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
          </motion.div>
        )}
      </AnimatePresence>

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
