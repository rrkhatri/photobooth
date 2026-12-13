/** Quick check: session:start broadcasts gapSeconds + shotCount + photoShape
 *  in session:begin — whoever taps start sets all three for both phones. */
import { io } from 'socket.io-client'

const A = io('http://localhost:3003', { transports: ['websocket'] })
const B = io('http://localhost:3003', { transports: ['websocket'] })

const done = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${msg}`)
  A.disconnect()
  B.disconnect()
  process.exit(ok ? 0 : 1)
}

A.on('room:create', () => {})
A.emit('room:create', { name: 'Rohan' }, (res: { ok: boolean; roomCode?: string; joinToken?: string }) => {
  if (!res.ok || !res.roomCode) return done(false, 'create failed')
  B.emit('room:join', { code: res.roomCode, name: 'Priya', token: res.joinToken }, (join: { ok: boolean }) => {
    if (!join.ok) return done(false, 'join failed')
    B.on('session:begin', (data?: { gapSeconds?: number; shotCount?: number; photoShape?: string }) => {
      const gap = data?.gapSeconds
      const shots = data?.shotCount
      const shape = data?.photoShape
      if (gap === 8 && shots === 6 && shape === 'square')
        done(true, `session:begin broadcast gapSeconds=${gap}, shotCount=${shots}, photoShape=${shape}`)
      else
        done(
          false,
          `expected gapSeconds=8 shotCount=6 photoShape=square, got ${JSON.stringify(data)}`,
        )
    })
    A.emit('session:start', { gapSeconds: 8, shotCount: 6, photoShape: 'square' })
  })
})

setTimeout(() => done(false, 'timeout waiting for session:begin'), 4000)
