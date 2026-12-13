/**
 * Booth for Two — embeddable realtime relay.
 *
 * Same protocol, security model and room logic as ./index.ts (the standalone
 * relay service), adapted for single-process deploys where the relay must
 * share the Next.js HTTP server on one port:
 *
 *   attachBoothRelay(httpServer)  // attaches socket.io on the DEFAULT path
 *
 * Differences from ./index.ts:
 *   • no own http server / port — attaches to the Next.js standalone server
 *   • socket.io path is the DEFAULT "/socket.io" (NOT "/"): the browser
 *     client (use-booth-socket.ts) connects same-origin and always speaks to
 *     the default engine.io path — the "?XTransformPort=3003" query it
 *     appends for the preview host's Caddy is simply ignored here
 *   • attaching is idempotent (a server is only instrumented once), so
 *     repeated calls from a patched server bootstrap are safe
 *
 * Keep the event protocol in sync with ./index.ts when it changes.
 */

import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import type { Server as HttpServer } from 'http'
import { Server, type Socket } from 'socket.io'

interface Partner {
  socketId: string
  name: string
}

interface SessionState {
  photos: Map<string, { name: string; photos: (string | null)[]; done: boolean }>
  /** how many photos this session's strip holds: 2, 4, 6 or 8 */
  shotCount: number
}

interface Room {
  code: string
  /** secret capability required to join — only the creator's invite link has it */
  joinToken: string
  host: Partner
  guest: Partner | null
  activeSession: boolean
  session: SessionState | null
  createdAt: number
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no 0/O/1/I
function generateCode(rooms: Map<string, Room>): string {
  for (;;) {
    let code = ''
    for (let i = 0; i < 4; i++) {
      code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]
    }
    if (!rooms.has(code)) return code
  }
}

function generateJoinToken(): string {
  return randomBytes(12).toString('base64url')
}

/** Constant-time comparison so tokens cannot be timing-probed. */
function tokensMatch(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest()
  const hb = createHash('sha256').update(b).digest()
  return timingSafeEqual(ha, hb)
}

/* ------------------------------------------------------------------ */
/* Per-IP rate limiting for join/create attempts                       */
/* ------------------------------------------------------------------ */

const RATE_WINDOW_MS = 60_000
const RATE_MAX_FAILURES = 8
const RATE_MAX_CREATES = 12

function clientIp(socket: Socket): string {
  return socket.handshake.headers['x-forwarded-for']?.toString().split(',')[0]?.trim() || socket.handshake.address
}

/* ------------------------------------------------------------------ */
/* Payload validation helpers                                          */
/* ------------------------------------------------------------------ */

function validName(raw: unknown): string | null {
  const name = String(raw ?? '').trim().slice(0, 24)
  return name.length > 0 ? name : null
}

/** Photos relayed between devices: base64 image data URLs, a few MB at most. */
function validPhotoPayload(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  if (!raw.startsWith('data:image/')) return null
  if (raw.length > 4_000_000) return null
  return raw
}

/** Live preview frames are tiny JPEGs — cap them well below photos. */
function validPreviewFrame(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  if (!raw.startsWith('data:image/')) return null
  if (raw.length > 500_000) return null
  return raw
}

function loadAllowedOrigins(): string | string[] {
  const raw = process.env.BOOTH_SERVICE_ORIGINS
  if (!raw || !raw.trim()) return '*'
  const origins = raw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
  if (origins.length === 0) return '*'
  if (origins.includes('*')) return '*'
  return origins
}

const attachedServers = new WeakSet<HttpServer>()

/** Attach the booth relay to an existing HTTP server (idempotent). */
export function attachBoothRelay(httpServer: HttpServer): void {
  if (attachedServers.has(httpServer)) return
  attachedServers.add(httpServer)

  const rooms = new Map<string, Room>()
  const rateBuckets = new Map<string, { failures: number; creates: number; resetAt: number }>()

  function bucketFor(ip: string) {
    const now = Date.now()
    let bucket = rateBuckets.get(ip)
    if (!bucket || bucket.resetAt <= now) {
      bucket = { failures: 0, creates: 0, resetAt: now + RATE_WINDOW_MS }
      rateBuckets.set(ip, bucket)
    }
    return bucket
  }

  const io = new Server(httpServer, {
    // DEFAULT path (/socket.io) — see the file header. The browser client
    // always connects to the default engine.io path, same-origin.
    cors: {
      origin: loadAllowedOrigins(),
      methods: ['GET', 'POST'],
    },
    pingTimeout: 60000,
    pingInterval: 25000,
    maxHttpBufferSize: 5e6,
  })

  io.on('connection', (socket) => {
    let room: Room | null = null
    let role: 'host' | 'guest' | null = null

    socket.on(
      'room:create',
      (data: { name: string }, cb?: (res: { ok: boolean; roomCode?: string; joinToken?: string; error?: string }) => void) => {
        const name = validName(data?.name)
        if (!name) {
          cb?.({ ok: false, error: 'Please tell us your name first.' })
          return
        }
        const bucket = bucketFor(clientIp(socket))
        if (bucket.creates >= RATE_MAX_CREATES) {
          cb?.({ ok: false, error: 'Too many booths opened from this network — try again in a minute.' })
          return
        }
        bucket.creates += 1

        const code = generateCode(rooms)
        const joinToken = generateJoinToken()
        const newRoom: Room = {
          code,
          joinToken,
          host: { socketId: socket.id, name },
          guest: null,
          activeSession: false,
          session: null,
          createdAt: Date.now(),
        }
        rooms.set(code, newRoom)
        room = newRoom
        role = 'host'
        socket.join(code)
        console.log(`[room] ${name} created booth ${code}`)
        cb?.({ ok: true, roomCode: code, joinToken })
      },
    )

    socket.on(
      'room:join',
      (
        data: { code: string; name: string; token: string },
        cb?: (res: { ok: boolean; partnerName?: string; error?: string }) => void,
      ) => {
        const name = validName(data?.name)
        const code = String(data?.code ?? '').trim().toUpperCase()
        const token = String(data?.token ?? '')
        if (!name) {
          cb?.({ ok: false, error: 'Please tell us your name first.' })
          return
        }
        if (!code || !token) {
          cb?.({ ok: false, error: 'Booth not found — open the invite link your partner sent.' })
          return
        }

        const bucket = bucketFor(clientIp(socket))
        if (bucket.failures >= RATE_MAX_FAILURES) {
          cb?.({ ok: false, error: 'Too many attempts — wait a minute and try again.' })
          return
        }

        const target = rooms.get(code)
        // The same generic error for unknown codes AND bad tokens, so neither
        // can be probed separately.
        if (!target || !tokensMatch(target.joinToken, token)) {
          bucket.failures += 1
          cb?.({ ok: false, error: 'Booth not found — open the invite link your partner sent.' })
          return
        }
        if (target.guest) {
          cb?.({ ok: false, error: 'This booth already has two people in it.' })
          return
        }
        if (target.activeSession) {
          cb?.({ ok: false, error: 'This booth is mid-session. Try again in a minute.' })
          return
        }

        target.guest = { socketId: socket.id, name }
        room = target
        role = 'guest'
        socket.join(code)
        io.to(target.host.socketId).emit('partner:joined', { name })
        console.log(`[room] ${name} joined booth ${code}`)
        cb?.({ ok: true, partnerName: target.host.name })
      },
    )

    socket.on('session:start', (data?: { gapSeconds?: number; shotCount?: number; photoShape?: string } | null) => {
      // Membership check: the socket must belong to this room.
      if (!room || (role !== 'host' && role !== 'guest')) return
      if (!room.guest || room.activeSession) return
      // The partner who taps start sets the pace + layout + photo shape for
      // both phones — the other side captures in the same shape, no choice.
      const raw = Math.round(Number(data?.gapSeconds))
      const gapSeconds = Number.isFinite(raw) ? Math.min(30, Math.max(1, raw)) : 5
      const rawShots = Math.round(Number(data?.shotCount))
      const shotCount = [2, 4, 6, 8].includes(rawShots) ? rawShots : 4
      const photoShape = ['portrait', 'landscape', 'square'].includes(String(data?.photoShape))
        ? String(data?.photoShape)
        : 'landscape'
      room.activeSession = true
      room.session = { photos: new Map(), shotCount }
      io.to(room.code).emit('session:begin', { gapSeconds, shotCount, photoShape })
      console.log(`[session] booth ${room.code} session started (${gapSeconds}s between shots, ${shotCount} photos, ${photoShape})`)
    })

    socket.on('photo:captured', (data: { index: number; photo: string }) => {
      if (!room || !room.session) return
      const photo = validPhotoPayload(data?.photo)
      if (!photo) return
      const shotCount = room.session.shotCount
      const index = Math.max(0, Math.min(shotCount - 1, Math.round(Number(data?.index)) || 0))
      const self = room.guest && room.guest.socketId === socket.id ? room.guest : room.host
      let entry = room.session.photos.get(socket.id)
      if (!entry) {
        entry = { name: self.name, photos: new Array(shotCount).fill(null), done: false }
        room.session.photos.set(socket.id, entry)
      }
      entry.photos[index] = photo
      socket.to(room.code).emit('partner:photo', { index, photo })
    })

    socket.on('session:complete', () => {
      if (!room || !room.session || !room.guest) return
      const shotCount = room.session.shotCount
      const self = room.session.photos.get(socket.id)
      if (self) self.done = true
      else room.session.photos.set(socket.id, { name: '', photos: new Array(shotCount).fill(null), done: true })

      const hostEntry = room.session.photos.get(room.host.socketId)
      const guestEntry = room.session.photos.get(room.guest.socketId)
      if (hostEntry?.done && guestEntry?.done) {
        io.to(room.code).emit('session:couple', {
          a: { name: room.host.name, photos: hostEntry.photos.map((p) => p ?? '') },
          b: { name: room.guest.name, photos: guestEntry.photos.map((p) => p ?? '') },
        })
        console.log(`[session] booth ${room.code} couple strip delivered`)
        room.activeSession = false
        room.session = null
      }
    })

    socket.on('preview:frame', (data: { frame: string }) => {
      if (!room) return
      const frame = validPreviewFrame(data?.frame)
      if (!frame) return
      socket.to(room.code).emit('preview:frame', { frame })
    })

    socket.on('disconnect', () => {
      if (!room) return
      console.log(`[room] ${role} left booth ${room.code}`)
      if (role === 'host') {
        rooms.delete(room.code)
        io.to(room.code).emit('partner:left')
      } else if (role === 'guest' && room.guest?.socketId === socket.id) {
        room.guest = null
        room.activeSession = false
        room.session = null
        io.to(room.host.socketId).emit('partner:left')
      }
      room = null
      role = null
    })

    socket.on('error', (error: unknown) => {
      console.error(`Socket error (${socket.id}):`, error)
    })
  })

  // Sweep abandoned rooms every 5 minutes
  const sweeper = setInterval(() => {
    const now = Date.now()
    for (const [ip, bucket] of rateBuckets) {
      if (bucket.resetAt <= now) rateBuckets.delete(ip)
    }
    for (const [code, r] of rooms) {
      if (now - r.createdAt > 3 * 60 * 60 * 1000) {
        rooms.delete(code)
        console.log(`[room] swept idle booth ${code}`)
      }
    }
  }, 5 * 60_000)
  sweeper.unref?.()

  console.log('[booth-relay] attached to the app HTTP server (path /socket.io)')
}
