/**
 * Empirical check: which request path does socket.io-client use when the app
 * calls io('/?XTransformPort=3003') (the exact call from use-booth-socket.ts)?
 * Logs every HTTP request + upgrade attempt against a dummy origin server.
 */
const http = require('http')

const server = http.createServer((req, res) => {
  console.log(`[http ${req.method}] ${req.url}`)
  res.statusCode = 400
  res.end('nope')
})

server.on('upgrade', (req, socket) => {
  console.log(`[upgrade] ${req.url}`)
  socket.destroy()
})

server.listen(0, '127.0.0.1', async () => {
  const port = server.address().port
  const { io } = require('/home/z/my-project/node_modules/socket.io-client')

  const variants = ['/?XTransformPort=3003', '/booth-relay/', '/socket-ws/']

  for (const uri of variants) {
    console.log(`\n=== io(${JSON.stringify(uri)}) ===`)
    await new Promise((resolve) => {
      const socket = io(`http://127.0.0.1:${port}${uri}`, {
        transports: ['websocket', 'polling'],
        forceNew: true,
        reconnection: false,
        timeout: 2500,
      })
      let done = false
      const finish = () => {
        if (done) return
        done = true
        socket.close()
        setTimeout(resolve, 200)
      }
      socket.on('connect', () => {
        console.log(`  -> connected, namespace=${socket.nsp}`)
        finish()
      })
      socket.on('connect_error', (err) => {
        console.log(`  -> connect_error: ${err.message}`)
        finish()
      })
      setTimeout(finish, 3000)
    })
  }

  server.close()
  process.exit(0)
})
