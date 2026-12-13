'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { io, type Socket } from 'socket.io-client'
import {
  clampGapSeconds,
  clampPhotoShape,
  clampShotCount,
  type CoupleData,
  type PhotoShapeId,
} from './types'

export interface CreateRoomResult {
  ok: boolean
  roomCode?: string
  /** secret join capability — share it as part of the invite link */
  joinToken?: string
  error?: string
}

export interface JoinRoomResult {
  ok: boolean
  partnerName?: string
  error?: string
}

export interface SocketHandlers {
  onPartnerJoined?: (name: string) => void
  onPartnerLeft?: () => void
  onCouple?: (data: CoupleData) => void
  /** a synced session just started (either partner hit start) */
  onSessionBegin?: () => void
  /** unintentional disconnect (not a deliberate leave) */
  onDisconnected?: () => void
}

interface PartnerPhotoEvent {
  index: number
  photo: string
}

/**
 * Lazily connects to the booth relay service and manages room + session state.
 * The socket is created on first use (create/join a booth) so solo users
 * never touch it.
 *
 * Where the relay lives depends on the deployment:
 *   • single-port runtimes (ZCode Sites cloud, a custom server using
 *     relay-attach.ts): the relay is embedded in the app's own HTTP server
 *     and answers same-origin at the DEFAULT engine.io path (/socket.io).
 *   • this workspace's preview host: a standalone relay on port 3003
 *     (mini-services/booth-service), reached same-origin through Caddy,
 *     which routes by the XTransformPort query param.
 *   • any other deployment: set NEXT_PUBLIC_BOOTH_SERVICE_URL (build-time)
 *     to the relay's public base URL, e.g. https://booth-ws.example.com.
 * We probe which route answers an engine.io handshake before creating the
 * socket, so the app works on all of the above without configuration.
 */
export function useBoothSocket() {
  const socketRef = useRef<Socket | null>(null)
  const intentionalLeave = useRef(false)
  const [connected, setConnected] = useState(false)
  const [roomCode, setRoomCode] = useState<string | null>(null)
  const [joinToken, setJoinToken] = useState<string | null>(null)
  const [partnerName, setPartnerName] = useState<string | null>(null)
  const [partnerOnline, setPartnerOnline] = useState(false)
  const [sessionRunning, setSessionRunning] = useState(false)
  const [sessionGap, setSessionGap] = useState<number | null>(null)
  const [sessionShotCount, setSessionShotCount] = useState<number | null>(null)
  const [sessionPhotoShape, setSessionPhotoShape] = useState<PhotoShapeId | null>(null)
  const [partnerPhotos, setPartnerPhotos] = useState<string[]>([])
  const [coupleData, setCoupleData] = useState<CoupleData | null>(null)

  const handlersRef = useRef<SocketHandlers>({})
  const frameHandlerRef = useRef<((frame: string) => void) | null>(null)
  const socketPromiseRef = useRef<Promise<Socket> | null>(null)

  /** Probe whether same-origin /socket.io answers an engine.io handshake
   * (i.e. the relay is embedded in the app server). One cheap request,
 * cached for the lifetime of this hook — done before the first room
   * create/join, never blocking solo mode. */
  const probeSameOriginRelay = useCallback(async (): Promise<boolean> => {
    try {
      const response = await fetch(`/socket.io/?EIO=4&transport=polling&probe=${Date.now()}`, {
        cache: 'no-store',
      })
      if (!response.ok) return false
      const text = (await response.text()).trim()
      // engine.io OPEN packet: 0{"sid":…
      return text.startsWith('0{')
    } catch {
      return false
    }
  }, [])

  const wireSocket = useCallback((socket: Socket) => {
    socket.on('connect', () => setConnected(true))
    socket.on('disconnect', () => {
      setConnected(false)
      setPartnerOnline(false)
      if (!intentionalLeave.current) handlersRef.current.onDisconnected?.()
      intentionalLeave.current = false
    })
    socket.on('connect_error', () => setConnected(false))
    socket.on('partner:joined', (data: { name: string }) => {
      setPartnerName(data.name)
      setPartnerOnline(true)
      handlersRef.current.onPartnerJoined?.(data.name)
    })
    socket.on('partner:left', () => {
      setPartnerOnline(false)
      setPartnerPhotos([])
      handlersRef.current.onPartnerLeft?.()
    })
    socket.on('session:begin', (data?: { gapSeconds?: number; shotCount?: number; photoShape?: string }) => {
      setSessionRunning(true)
      // whoever started picks the pace + layout + photo shape for both phones
      setSessionGap(data?.gapSeconds ? clampGapSeconds(data.gapSeconds) : null)
      setSessionShotCount(data?.shotCount ? clampShotCount(data.shotCount) : null)
      setSessionPhotoShape(data?.photoShape ? clampPhotoShape(data.photoShape) : null)
      setCoupleData(null)
      setPartnerPhotos([])
      handlersRef.current.onSessionBegin?.()
    })
    socket.on('partner:photo', (data: PartnerPhotoEvent) => {
      setPartnerPhotos((prev) => {
        const next = [...prev]
        next[data.index] = data.photo
        return next
      })
    })
    socket.on('session:couple', (data: CoupleData) => {
      setCoupleData(data)
      setSessionRunning(false)
      handlersRef.current.onCouple?.(data)
    })
    socket.on('preview:frame', (data: { frame: string }) => {
      frameHandlerRef.current?.(data.frame)
    })
    return socket
  }, [])

  /** Resolve (and lazily create) the relay socket. Decides the connect URL
   * once per hook lifetime: same-origin default path when an embedded relay
   * answers there, otherwise the preview host's XTransformPort route. */
  const getSocket = useCallback((): Promise<Socket> => {
    if (socketRef.current) return Promise.resolve(socketRef.current)
    if (socketPromiseRef.current) return socketPromiseRef.current
    const promise = (async () => {
      const serviceUrl = process.env.NEXT_PUBLIC_BOOTH_SERVICE_URL ?? ''
      let url = serviceUrl ? `${serviceUrl.replace(/\/+$/, '')}/` : '/'
      if (!serviceUrl) {
        const sameOrigin = await probeSameOriginRelay()
        if (!sameOrigin) {
          // no embedded relay answering same-origin — the preview host
          // runs the standalone relay on port 3003 and its Caddy routes
          // this query param to it (see Caddyfile; do not change the path,
          // Caddy uses it to forward to the right port).
          url = '/?XTransformPort=3003'
        }
      }
      const socket = wireSocket(
        io(url, {
          transports: ['websocket', 'polling'],
          forceNew: true,
          reconnection: true,
          reconnectionAttempts: 5,
          reconnectionDelay: 1000,
          timeout: 10000,
        }),
      )
      socketRef.current = socket
      return socket
    })()
    socketPromiseRef.current = promise
    return promise
  }, [probeSameOriginRelay, wireSocket])

  const setHandlers = useCallback((handlers: SocketHandlers) => {
    handlersRef.current = handlers
  }, [])

  /** Register the receiver for partner live-preview frames (img.src updates) */
  const setFrameHandler = useCallback((cb: ((frame: string) => void) | null) => {
    frameHandlerRef.current = cb
  }, [])

  const withAckTimeout = useCallback(
    (
      emit: (done: (res: { ok: boolean }) => void) => void,
    ): Promise<{ ok: boolean; error?: string }> =>
      new Promise((resolve) => {
        let settled = false
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true
            resolve({ ok: false, error: 'Could not reach the booth service — try again.' })
          }
        }, 8000)
        emit((res) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve(res)
        })
      }),
    [],
  )

  const createRoom = useCallback(
    (name: string): Promise<CreateRoomResult> => {
      const run = async (): Promise<CreateRoomResult> => {
        const socket = await getSocket()
        const result = await withAckTimeout((done) => {
          const send = () => socket.emit('room:create', { name }, done)
          if (socket.connected) {
            send()
          } else {
            socket.once('connect', send)
          }
        })
        const res = result as CreateRoomResult
        if (res.ok && res.roomCode) {
          setRoomCode(res.roomCode)
          setJoinToken(res.joinToken ?? null)
        }
        return res
      }
      return run()
    },
    [getSocket, withAckTimeout],
  )

  const joinRoom = useCallback(
    (code: string, name: string, token: string): Promise<JoinRoomResult> => {
      const run = async (): Promise<JoinRoomResult> => {
        const socket = await getSocket()
        const result = await withAckTimeout((done) => {
          const send = () => socket.emit('room:join', { code, name, token }, done)
          if (socket.connected) {
            send()
          } else {
            socket.once('connect', send)
          }
        })
        const res = result as JoinRoomResult
        if (res.ok) {
          setRoomCode(code.trim().toUpperCase())
          setPartnerName(res.partnerName ?? null)
          setPartnerOnline(true)
        }
        return res
      }
      return run()
    },
    [getSocket, withAckTimeout],
  )

  const startSession = useCallback(
    (gapSeconds: number, shotCount?: number, photoShape?: PhotoShapeId) => {
      socketRef.current?.emit('session:start', { gapSeconds, shotCount, photoShape })
    },
    [],
  )

  const sendPhoto = useCallback((index: number, photo: string) => {
    socketRef.current?.emit('photo:captured', { index, photo })
  }, [])

  const sendComplete = useCallback(() => {
    socketRef.current?.emit('session:complete')
  }, [])

  const sendPreviewFrame = useCallback((frame: string) => {
    socketRef.current?.emit('preview:frame', { frame })
  }, [])

  /** Clean up session state so the same booth can run another round */
  const resetSession = useCallback(() => {
    setSessionRunning(false)
    setSessionGap(null)
    setSessionShotCount(null)
    setSessionPhotoShape(null)
    setPartnerPhotos([])
    setCoupleData(null)
  }, [])

  /** Deliberately leave: disconnects the socket for real */
  const leaveRoom = useCallback(() => {
    intentionalLeave.current = true
    socketRef.current?.disconnect()
    socketRef.current = null
    socketPromiseRef.current = null
    setConnected(false)
    setRoomCode(null)
    setJoinToken(null)
    setPartnerName(null)
    setPartnerOnline(false)
    setSessionRunning(false)
    setSessionGap(null)
    setSessionShotCount(null)
    setSessionPhotoShape(null)
    setPartnerPhotos([])
    setCoupleData(null)
  }, [])

  useEffect(() => {
    return () => {
      intentionalLeave.current = true
      socketRef.current?.disconnect()
      socketRef.current = null
      socketPromiseRef.current = null
    }
  }, [])

  return {
    connected,
    roomCode,
    joinToken,
    partnerName,
    partnerOnline,
    sessionRunning,
    sessionGap,
    sessionShotCount,
    sessionPhotoShape,
    partnerPhotos,
    coupleData,
    createRoom,
    joinRoom,
    startSession,
    sendPhoto,
    sendComplete,
    sendPreviewFrame,
    setHandlers,
    setFrameHandler,
    resetSession,
    leaveRoom,
  }
}

export type BoothSocket = ReturnType<typeof useBoothSocket>
