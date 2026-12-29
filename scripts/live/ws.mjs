import { WebSocketServer } from 'ws'
import { channel } from './peer.mjs'
import { limit } from './descriptor.mjs'

export function bindWebSocket(host, server, authority) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: limit, perMessageDeflate: false })
  server.on('upgrade', (req, stream, head) => {
    const { origin } = req.headers
    if (
      req.headers.host !== authority ||
      req.url !== '/bridge/live' ||
      (origin !== undefined && !host.origins.has(origin))
    )
      return stream.destroy()
    sockets.handleUpgrade(req, stream, head, (socket) => {
      const peer = channel(host, 'ws', {
        origin,
        write(text) {
          return new Promise((resolve, reject) =>
            socket.send(text, (error) => (error ? reject(error) : resolve())),
          )
        },
        disconnect: () => socket.terminate(),
      })
      let pending = Promise.resolve()
      let count = 0
      let size = 0
      socket.on('message', (bytes, binary) => {
        const mark = host.frame?.('ws', socket)
        if (binary) return socket.close(1003)
        if (++count > 128 || (size += bytes.length) > limit * 2) return socket.close(1013)
        socket.pause()
        pending = pending
          .then(() => peer.receive(bytes.toString('utf8'), mark))
          .catch((error) => {
            host.report('ws', error.code ?? 'live.transportUnavailable')
            peer.close()
          })
          .finally(() => {
            size -= bytes.length
            if (!--count) socket.resume()
          })
      })
      socket.once('close', peer.close)
      // ws sends its own close frame (1009 for oversized payloads).
      socket.on('error', (error) => host.report('ws', error.code))
    })
  })
  return () => sockets.close()
}
