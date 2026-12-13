/**
 * E2E test for the booth relay service (mini-services/booth-service, port 3003).
 * Simulates two partners: create room (receiving code + join token), join,
 * synced session, photo exchange, and verifies session:couple delivery,
 * partner:left notifications, token enforcement and join rate limiting.
 *
 * NOTE: the rate-limit check burns the per-IP join budget for 60s, so run
 * scripts/test-gap-broadcast.ts BEFORE this one (or wait a minute after).
 */
import { io } from 'socket.io-client'

const URL = process.env.BOOTH_SERVICE_URL ?? 'http://localhost:3003'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
  Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`TIMEOUT: ${label}`)), ms)),
  ])

const results: string[] = []
const check = (name: string, condition: boolean) => {
  results.push(`${condition ? 'PASS' : 'FAIL'} — ${name}`)
  if (!condition) process.exitCode = 1
}

interface CreateResult {
  ok: boolean
  roomCode?: string
  joinToken?: string
  error?: string
}
interface JoinResult {
  ok: boolean
  partnerName?: string
  error?: string
}

function createRoom(socket: ReturnType<typeof io>, name: string): Promise<CreateResult> {
  return withTimeout(
    new Promise<CreateResult>((resolve) => socket.emit('room:create', { name }, resolve)),
    5000,
    'room:create ack',
  )
}

function joinRoom(
  socket: ReturnType<typeof io>,
  payload: { code: string; name: string; token: string },
): Promise<JoinResult> {
  return withTimeout(
    new Promise<JoinResult>((resolve) => socket.emit('room:join', payload, resolve)),
    5000,
    'room:join ack',
  )
}

async function main() {
  const host = io(URL, { transports: ['websocket'] })
  const guest = io(URL, { transports: ['websocket'] })
  const partnerEvents: string[] = []

  await withTimeout(
    new Promise<void>((resolve) => {
      let n = 0
      host.on('connect', onOne)
      guest.on('connect', onOne)
      function onOne() {
        n += 1
        if (n === 2) resolve()
      }
    }),
    5000,
    'both clients connect',
  )
  check('both clients connected', host.connected && guest.connected)

  // 1. host creates a room — gets the code AND the join token
  const created = await createRoom(host, 'Ava')
  check(
    'room created with code + join token',
    created.ok === true &&
      !!created.roomCode &&
      created.roomCode!.length === 4 &&
      typeof created.joinToken === 'string' &&
      created.joinToken!.length >= 8,
  )
  const code = created.roomCode!
  const token = created.joinToken!

  // host should not hear about partner joining from itself
  let hostPartnerJoined = false
  host.on('partner:joined', (d: { name: string }) => {
    hostPartnerJoined = true
    partnerEvents.push(`partner:joined:${d.name}`)
  })
  host.on('partner:left', () => partnerEvents.push('partner:left'))
  host.on('session:begin', () => partnerEvents.push('session:begin'))
  host.on('session:couple', () => partnerEvents.push('session:couple'))

  // 2. guest joins with a bad code (valid-looking token)
  const badCode = await joinRoom(guest, { code: 'ZZZZ', name: 'Noah', token })
  check('invalid code rejected', badCode.ok === false && !!badCode.error)

  // 3. guest joins with the right code but a WRONG token — same generic error
  const badToken = await joinRoom(guest, { code, name: 'Noah', token: `${token}x` })
  check(
    'wrong token rejected with the same generic message as a bad code',
    badToken.ok === false && badToken.error === badCode.error,
  )

  // 4. guest joins for real with code + token
  const joined = await joinRoom(guest, { code, name: 'Noah', token })
  check('guest joined with code + token, sees partner name', joined.ok === true && joined.partnerName === 'Ava')
  await wait(200)
  check('host notified of partner join', hostPartnerJoined)

  // 5. preview frame relay
  const frameReceived = new Promise<boolean>((resolve) => {
    guest.on('preview:frame', (d: { frame: string }) => resolve(d.frame === 'data:image/jpeg,test'))
  })
  host.emit('preview:frame', { frame: 'data:image/jpeg,test' })
  check('preview frame relayed', await withTimeout(frameReceived, 3000, 'preview relay'))

  // 5b. invalid payloads are dropped server-side
  const garbagePhoto = new Promise<boolean>((resolve) => {
    guest.once('partner:photo', () => resolve(false))
    setTimeout(() => resolve(true), 400)
  })
  host.emit('photo:captured', { index: 0, photo: 'HOST-PHOTO-NOT-A-DATA-URL' })
  check('non-data-url photo payload dropped', await garbagePhoto)

  // 6. host starts the session — both must get session:begin with gap + layout + shape
  const hostBegin = new Promise<{ photoShape?: string }>((resolve) =>
    host.once('session:begin', (d: { photoShape?: string }) => resolve(d)),
  )
  const guestBegin = new Promise<{ photoShape?: string }>((resolve) =>
    guest.once('session:begin', (d: { photoShape?: string }) => resolve(d)),
  )
  host.emit('session:start', { gapSeconds: 5, shotCount: 6, photoShape: 'portrait' })
  const hostBeginData = await withTimeout(hostBegin, 3000, 'host begin')
  const guestBeginData = await withTimeout(guestBegin, 3000, 'guest begin')
  check('host got session:begin', !!hostBeginData)
  check('guest got session:begin', !!guestBeginData)
  check(
    'session:begin carries the broadcast photo shape (portrait)',
    hostBeginData.photoShape === 'portrait' && guestBeginData.photoShape === 'portrait',
  )

  // 7. photo relay — host photo 5 (six-photo layout) goes to guest
  const guestGotPhoto = new Promise<string>((resolve) => {
    guest.once('partner:photo', (d: { index: number; photo: string }) =>
      resolve(`${d.index}:${d.photo}`),
    )
  })
  host.emit('photo:captured', { index: 5, photo: 'data:image/jpeg;base64,SE9TVC1QSE9UTy01' })
  check(
    'photo index 5 relayed to partner (6-photo layout)',
    (await withTimeout(guestGotPhoto, 3000, 'photo relay')) ===
      '5:data:image/jpeg;base64,SE9TVC1QSE9UTy01',
  )

  // 8. both complete with 6 photos → session:couple to both
  const hostCouple = new Promise<{ a: { name: string; photos: string[] }; b: { name: string; photos: string[] } }>((resolve) => {
    host.once('session:couple', (d: { a: { name: string; photos: string[] }; b: { name: string; photos: string[] } }) => resolve(d))
  })
  const guestCouple = new Promise<{ a: { name: string; photos: string[] }; b: { name: string; photos: string[] } }>((resolve) => {
    guest.once('session:couple', (d: { a: { name: string; photos: string[] }; b: { name: string; photos: string[] } }) => resolve(d))
  })
  for (let i = 0; i < 6; i++) host.emit('photo:captured', { index: i, photo: `data:image/jpeg;base64,SCRp` })
  host.emit('session:complete')
  for (let i = 0; i < 6; i++) guest.emit('photo:captured', { index: i, photo: `data:image/jpeg;base64,R0Rp` })
  guest.emit('session:complete')

  const coupleFromHost = await withTimeout(hostCouple, 4000, 'host session:couple')
  const coupleFromGuest = await withTimeout(guestCouple, 4000, 'guest session:couple')
  check(
    'couple data: host first, names correct',
    coupleFromHost.a.name === 'Ava' &&
      coupleFromHost.b.name === 'Noah' &&
      coupleFromGuest.a.name === 'Ava' &&
      coupleFromGuest.b.name === 'Noah',
  )
  check(
    'couple data carries 6 photos per side',
    coupleFromHost.a.photos.length === 6 && coupleFromHost.b.photos.length === 6 &&
      coupleFromHost.b.photos[5] === 'data:image/jpeg;base64,R0Rp',
  )

  // 9. guest disconnects → host notified
  const hostPartnerLeft = new Promise<boolean>((resolve) => {
    host.once('partner:left', () => resolve(true))
  })
  guest.disconnect()
  check('host notified when guest leaves', await withTimeout(hostPartnerLeft, 3000, 'partner:left'))

  // 10. rejoin scenario with a fresh pair of sockets (token flow again)
  const host2 = io(URL, { transports: ['websocket'] })
  const guest2 = io(URL, { transports: ['websocket'] })
  await wait(300)
  const created2 = await createRoom(host2, 'Solo1')
  const joined2 = await joinRoom(guest2, {
    code: created2.roomCode!,
    name: 'Solo2',
    token: created2.joinToken!,
  })
  check('second room works with a fresh guest', joined2.ok === true && joined2.partnerName === 'Solo1')

  // 11. join rate limiting: burn the remaining failure budget for this IP
  //     (2 failures were already counted in steps 2-3) and verify lockout.
  let rateLimited = false
  for (let attempt = 0; attempt < 8 && !rateLimited; attempt++) {
    const res = await joinRoom(guest2, { code: 'ZZZZ', name: 'Brute', token: 'nope' })
    if (res.ok === false && res.error?.includes('Too many attempts')) rateLimited = true
  }
  check('brute-force joins get rate limited', rateLimited)

  host.disconnect()
  host2.disconnect()
  guest.disconnect()
  guest2.disconnect()
  await wait(200)

  console.log('\n— Booth relay service e2e —')
  for (const line of results) console.log(line)
  const failed = results.filter((r) => r.startsWith('FAIL')).length
  console.log(`\n${results.length - failed}/${results.length} checks passed`)
  process.exit(failed > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error('E2E crashed:', error)
  process.exit(1)
})
