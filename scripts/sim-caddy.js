#!/usr/bin/env node
/**
 * Sim-Caddy: reproduces the preview host's XTransformPort routing exactly
 * like the platform Caddyfile:
 *   query XTransformPort=<port>  -> reverse_proxy localhost:<port>
 *   everything else             -> reverse_proxy localhost:3000
 * Websocket upgrades included. Listens on 0.0.0.0:81.
 */
const http = require('http')
const net = require('net')

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  const portParam = url.searchParams.get('XTransformPort')
  const port = portParam ? Number(portParam) : 3000
  proxyRequest(req, res, port)
})

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x')
  const portParam = url.searchParams.get('XTransformPort')
  const port = portParam ? Number(portParam) : 3000
  proxyUpgrade(req, socket, head, port)
})

function proxyRequest(req, res, port) {
  const opts = {
    host: '127.0.0.1',
    port,
    method: req.method,
    path: req.url,
    headers: { ...req.headers, host: 'preview.local' },
  }
  const upstream = http.request(opts, (ur) => {
    res.writeHead(ur.statusCode, ur.headers)
    ur.pipe(res)
  })
  upstream.on('error', () => {
    res.writeHead(502, { 'content-type': 'text/plain' })
    res.end('sim-caddy upstream error')
  })
  req.pipe(upstream)
}

function proxyUpgrade(req, socket, head, port) {
  const upstream = net.connect(port, '127.0.0.1', () => {
    const lines = [
      `${req.method} ${req.url} HTTP/1.1`,
      ...Object.entries({ ...req.headers, host: 'preview.local' }).map(([k, v]) => `${k}: ${v}`),
      '\r\n',
    ]
    upstream.write(lines.join('\r\n'))
    if (head && head.length) upstream.write(head)
    socket.pipe(upstream)
    upstream.pipe(socket)
  })
  upstream.on('error', () => socket.destroy())
  socket.on('error', () => upstream.destroy())
}

server.listen(8181, '0.0.0.0', () => console.log('sim-caddy on :8181 (XTransformPort routing like the preview host)'))
