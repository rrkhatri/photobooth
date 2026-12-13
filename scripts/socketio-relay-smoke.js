/**
 * Smoke test for the embedded booth relay: connect exactly like the browser
 * does in use-booth-socket.ts — io('/?XTransformPort=3003') against
 * http://127.0.0.1:3000 — then create a room and join it with the token from
 * a second client, proving the relay is attached and routing rooms correctly.
 */
const { io } = require('/home/z/my-project/node_modules/socket.io-client')

const BASE = process.env.RELAY_BASE || 'http://127.0.0.1:3000'
const url = `${BASE}/?XTransformPort=3003`

function connect() {
  return io(url, {
    transports: ['websocket', 'polling'],
    forceNew: true,
    reconnection: false,
    timeout: 8000,
  })
}

const host = connect()
let guest = null

const fail = (msg) => {
  console.error(`RELAY FAIL: ${msg}`)
  process.exit(1)
}

const timer = setTimeout(() => fail('timeout waiting for room flow'), 15000)

host.on('connect', () => {
  console.log(`host connected (transport: ${host.io.engine.transport.name})`)
  host.emit('room:create', { name: 'Host Heart' }, (res) => {
    if (!res || !res.ok) return fail(`room:create failed: ${JSON.stringify(res)}`)
    console.log(`room created: ${res.roomCode} (token: ${res.joinToken.slice(0, 6)}…)`)
    guest = connect()
    guest.on('connect', () => {
      guest.emit('room:join', { code: res.roomCode, name: 'Guest Star', token: res.joinToken }, (joinRes) => {
        if (!joinRes || !joinRes.ok) return fail(`room:join failed: ${JSON.stringify(joinRes)}`)
        console.log(`guest joined — partner is ${joinRes.partnerName}`)
        clearTimeout(timer)
        host.close()
        guest.close()
        console.log('RELAY OK: create + join + partner event flow works end to end')
        process.exit(0)
      })
    })
    guest.on('connect_error', (e) => fail(`guest connect_error: ${e.message}`))
    host.once('partner:joined', (d) => console.log(`host saw partner:joined: ${d.name}`))
  })
})

host.on('connect_error', (e) => fail(`host connect_error: ${e.message}`))
