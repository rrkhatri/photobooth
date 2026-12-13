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

  const ensureSocket = useCallback(() => {
    if (socketRef.current) return socketRef.current
    // On this project's preview host, the relay service is reached
    // same-origin through Caddy using the XTransformPort query param
    // (never a port in the URL — see Caddyfile; do not change the path,
    // Caddy uses it to forward to the right port).
    // On other deployments, set NEXT_PUBLIC_BOOTH_SERVICE_URL to the relay
    // service's public base URL, e.g. https://booth-ws.example.com
    const serviceUrl = process.env.NEXT_PUBLIC_BOOTH_SERVICE_URL ?? ''
    const socket = io(
      serviceUrl ? `${serviceUrl.replace(/\/+$/, '')}/` : '/?XTransformPort=3003',
      {
        transports: ['websocket', 'polling'],
        forceNew: true,
        reconnection: true,
        reconnectionAttempts: 5,
        reconnectionDelay: 1000,
        timeout: 10000,
      },
    )
    socketRef.current = socket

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
      const socket = ensureSocket()
      return withAckTimeout((done) => {
        const send = () => socket.emit('room:create', { name }, done)
        if (socket.connected) {
          send()
        } else {
          socket.once('connect', send)
        }
      }).then((res) => {
        const result = res as CreateRoomResult
        if (result.ok && result.roomCode) {
          setRoomCode(result.roomCode)
          setJoinToken(result.joinToken ?? null)
        }
        return result
      })
    },
    [ensureSocket, withAckTimeout],
  )

  const joinRoom = useCallback(
    (code: string, name: string, token: string): Promise<JoinRoomResult> => {
      const socket = ensureSocket()
      return withAckTimeout((done) => {
        const send = () => socket.emit('room:join', { code, name, token }, done)
        if (socket.connected) {
          send()
        } else {
          socket.once('connect', send)
        }
      }).then((res) => {
        const result = res as JoinRoomResult
        if (result.ok) {
          setRoomCode(code.trim().toUpperCase())
          setPartnerName(result.partnerName ?? null)
          setPartnerOnline(true)
        }
        return result
      })
    },
    [ensureSocket, withAckTimeout],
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
