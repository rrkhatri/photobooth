/**
 * Reproduce the browser's exact connection from use-booth-socket.ts against
 * the LIVE deployed site: io('/?XTransformPort=3003') with the same options.
 * Logs the transport actually used, connect/connect_error, and the
 * room:create ack (the same call "Open our booth" makes).
 */
const { io } = require('/home/z/my-project/node_modules/socket.io-client')

const BASE = process.env.RELAY_BASE || 'https://booth-for-two-xabl.zai-ai.site'
const url = `${BASE}/?XTransformPort=3003`

console.log(`connecting to ${url} ...`)
const socket = io(url, {
  transports: ['websocket', 'polling'],
  forceNew: true,
  reconnection: false,
  timeout: 10000,
})

const fail = (msg) => {
  console.error(`FAIL: ${msg}`)
  process.exit(1)
}

const timer = setTimeout(() => fail('timeout: never connected'), 15000)

socket.io.on('reconnect_attempt', (n) => console.log(`reconnect attempt ${n}`))

socket.on('connect', () => {
  console.log(`connected (transport: ${socket.io.engine.transport.name}, id: ${socket.id})`)
  const t = setTimeout(() => fail('room:create ack never arrived (this is the user-visible bug)'), 9000)
  socket.timeout(8000).emit('room:create', { name: 'Probe Host' }, (err, res) => {
    clearTimeout(t)
    if (err) return fail(`room:create ack error: ${err.message}`)
    if (!res || !res.ok) return fail(`room:create rejected: ${JSON.stringify(res)}`)
    console.log(`room:create OK -> room ${res.roomCode}, token ${res.joinToken.slice(0, 6)}…`)
    clearTimeout(timer)
    socket.disconnect()
    console.log('PASS: live relay reachable + room flow works from here')
    process.exit(0)
  })
})

socket.on('connect_error', (e) => {
  console.error(`connect_error: ${e.message} (desc: ${e.description || '-'})`)
})

socket.io.engine.on('upgrade', (t) => console.log(`engine upgraded to: ${t.name}`))
socket.io.engine.on('upgrade_error', (e) => console.log(`upgrade_error: ${e.message}`))
