import { createServer } from 'http'
import { Server } from 'socket.io'

// Booth for Two — realtime relay service
// Manages photo booth rooms for long-distance couples:
// room codes, synced session starts, live partner preview frames and photo relay.

const httpServer = createServer()
const io = new Server(httpServer, {
  // DO NOT change the path, it is used by Caddy to forward the request to the correct port
  path: '/',
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
  pingTimeout: 60000,
  pingInterval: 25000,
  maxHttpBufferSize: 5e6,
})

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
  host: Partner
  guest: Partner | null
  activeSession: boolean
  session: SessionState | null
  createdAt: number
}

const rooms = new Map<string, Room>()

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no 0/O/1/I
function generateCode(): string {
  for (;;) {
    let code = ''
    for (let i = 0; i < 4; i++) {
      code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]
    }
    if (!rooms.has(code)) return code
  }
}

io.on('connection', (socket) => {
  let room: Room | null = null
  let role: 'host' | 'guest' | null = null

  socket.on('room:create', (data: { name: string }, cb?: (res: { ok: boolean; roomCode?: string; error?: string }) => void) => {
    const name = String(data?.name ?? '').trim().slice(0, 24)
    if (!name) {
      cb?.({ ok: false, error: 'Please tell us your name first.' })
      return
    }
    const code = generateCode()
    const newRoom: Room = {
      code,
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
    cb?.({ ok: true, roomCode: code })
  })

  socket.on('room:join', (data: { code: string; name: string }, cb?: (res: { ok: boolean; partnerName?: string; error?: string }) => void) => {
    const name = String(data?.name ?? '').trim().slice(0, 24)
    const code = String(data?.code ?? '').trim().toUpperCase()
    if (!name) {
      cb?.({ ok: false, error: 'Please tell us your name first.' })
      return
    }
    const target = rooms.get(code)
    if (!target) {
      cb?.({ ok: false, error: 'Booth not found. Double-check the code with your partner.' })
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
  })

  socket.on('session:start', (data?: { gapSeconds?: number; shotCount?: number } | null) => {
    if (!room || role !== 'host' && role !== 'guest') return
    if (!room.guest || room.activeSession) return
    // The partner who taps start sets the pace + layout for both phones.
    const raw = Math.round(Number(data?.gapSeconds))
    const gapSeconds = Number.isFinite(raw) ? Math.min(30, Math.max(1, raw)) : 5
    const rawShots = Math.round(Number(data?.shotCount))
    const shotCount = [2, 4, 6, 8].includes(rawShots) ? rawShots : 4
    room.activeSession = true
    room.session = { photos: new Map(), shotCount }
    io.to(room.code).emit('session:begin', { gapSeconds, shotCount })
    console.log(`[session] booth ${room.code} session started (${gapSeconds}s between shots, ${shotCount} photos)`)
  })

  socket.on('photo:captured', (data: { index: number; photo: string }) => {
    if (!room || !room.session) return
    const shotCount = room.session.shotCount
    const index = Math.max(0, Math.min(shotCount - 1, Number(data?.index) || 0))
    const photo = String(data?.photo ?? '')
    if (!photo) return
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
    const frame = String(data?.frame ?? '')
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
setInterval(() => {
  const now = Date.now()
  for (const [code, r] of rooms) {
    if (now - r.createdAt > 3 * 60 * 60 * 1000) {
      rooms.delete(code)
      console.log(`[room] swept idle booth ${code}`)
    }
  }
}, 5 * 60 * 1000)

const PORT = 3003
httpServer.listen(PORT, () => {
  console.log(`Booth relay service running on port ${PORT}`)
})

process.on('SIGTERM', () => {
  httpServer.close(() => process.exit(0))
})
process.on('SIGINT', () => {
  httpServer.close(() => process.exit(0))
})
