/**
 * E2E test for the booth relay service (mini-services/booth-service, port 3003).
 * Simulates two partners: create room, join, synced session, photo exchange,
 * and verifies the session:couple delivery + partner:left notifications.
 */
import { io } from 'socket.io-client'

const URL = 'http://localhost:3003'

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

  // 1. host creates a room
  const created = (await withTimeout(
    new Promise<{ ok: boolean; roomCode?: string; error?: string }>((resolve) => {
      host.emit('room:create', { name: 'Ava' }, resolve)
    }),
    5000,
    'room:create ack',
  )) as { ok: boolean; roomCode?: string }
  check('room created with code', created.ok === true && !!created.roomCode && created.roomCode!.length === 4)

  // host should not hear about partner joining from itself
  let hostPartnerJoined = false
  host.on('partner:joined', (d: { name: string }) => {
    hostPartnerJoined = true
    partnerEvents.push(`partner:joined:${d.name}`)
  })
  host.on('partner:left', () => partnerEvents.push('partner:left'))
  host.on('session:begin', () => partnerEvents.push('session:begin'))
  host.on('session:couple', () => partnerEvents.push('session:couple'))

  // 2. guest joins with a bad code
  const bad = (await withTimeout(
    new Promise<{ ok: boolean; error?: string }>((resolve) => {
      guest.emit('room:join', { code: 'ZZZZ', name: 'Noah' }, resolve)
    }),
    5000,
    'bad join ack',
  )) as { ok: boolean; error?: string }
  check('invalid code rejected', bad.ok === false && !!bad.error)

  // 3. guest joins for real
  const joined = (await withTimeout(
    new Promise<{ ok: boolean; partnerName?: string }>((resolve) => {
      guest.emit('room:join', { code: created.roomCode, name: 'Noah' }, resolve)
    }),
    5000,
    'room:join ack',
  )) as { ok: boolean; partnerName?: string }
  check('guest joined, sees partner name', joined.ok === true && joined.partnerName === 'Ava')
  await wait(200)
  check('host notified of partner join', hostPartnerJoined)

  // 4. preview frame relay
  const frameReceived = new Promise<boolean>((resolve) => {
    guest.on('preview:frame', (d: { frame: string }) => resolve(d.frame === 'data:image/jpeg,test'))
  })
  host.emit('preview:frame', { frame: 'data:image/jpeg,test' })
  check('preview frame relayed', await withTimeout(frameReceived, 3000, 'preview relay'))

  // 5. host starts the session — both must get session:begin
  const hostBegin = new Promise<boolean>((resolve) =>
    host.once('session:begin', () => resolve(true)),
  )
  const guestBegin = new Promise<boolean>((resolve) =>
    guest.once('session:begin', () => resolve(true)),
  )
  host.emit('session:start')
  check('host got session:begin', await withTimeout(hostBegin, 3000, 'host begin'))
  check('guest got session:begin', await withTimeout(guestBegin, 3000, 'guest begin'))

  // 6. photo relay — host photo 0 goes to guest
  const guestGotPhoto = new Promise<string>((resolve) => {
    guest.once('partner:photo', (d: { index: number; photo: string }) =>
      resolve(`${d.index}:${d.photo}`),
    )
  })
  host.emit('photo:captured', { index: 0, photo: 'HOST-PHOTO-0' })
  check(
    'photo relayed to partner',
    (await withTimeout(guestGotPhoto, 3000, 'photo relay')) === '0:HOST-PHOTO-0',
  )

  // 7. both complete with 4 photos → session:couple to both
  const hostCouple = new Promise<{ a: { name: string }; b: { name: string } }>((resolve) => {
    host.once('session:couple', (d: { a: { name: string }; b: { name: string } }) => resolve(d))
  })
  const guestCouple = new Promise<{ a: { name: string }; b: { name: string } }>((resolve) => {
    guest.once('session:couple', (d: { a: { name: string }; b: { name: string } }) => resolve(d))
  })
  host.emit('photo:captured', { index: 1, photo: 'H1' })
  host.emit('photo:captured', { index: 2, photo: 'H2' })
  host.emit('photo:captured', { index: 3, photo: 'H3' })
  host.emit('session:complete')
  guest.emit('photo:captured', { index: 0, photo: 'G0' })
  guest.emit('photo:captured', { index: 1, photo: 'G1' })
  guest.emit('photo:captured', { index: 2, photo: 'G2' })
  guest.emit('photo:captured', { index: 3, photo: 'G3' })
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

  // 8. guest disconnects → host notified
  const hostPartnerLeft = new Promise<boolean>((resolve) => {
    host.once('partner:left', () => resolve(true))
  })
  guest.disconnect()
  check('host notified when guest leaves', await withTimeout(hostPartnerLeft, 3000, 'partner:left'))

  // 9. rejoin scenario with a fresh pair of sockets
  const host2 = io(URL, { transports: ['websocket'] })
  const guest2 = io(URL, { transports: ['websocket'] })
  await wait(300)
  const created2 = (await withTimeout(
    new Promise<{ ok: boolean; roomCode?: string }>((resolve) => {
      host2.emit('room:create', { name: 'Solo1' }, resolve)
    }),
    5000,
    'room:create 2',
  )) as { ok: boolean; roomCode?: string }
  const joined2 = (await withTimeout(
    new Promise<{ ok: boolean; partnerName?: string }>((resolve) => {
      guest2.emit('room:join', { code: created2.roomCode, name: 'Solo2' }, resolve)
    }),
    5000,
    'room:join 2',
  )) as { ok: boolean; partnerName?: string }
  check('second room works with a fresh guest', joined2.ok === true && joined2.partnerName === 'Solo1')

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
