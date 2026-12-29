import { once } from 'node:events'
import { WebSocket } from 'ws'
import { serveWorlds } from '../../examples/multi-world-runtime/serve.mjs'

/** Attach the existing v1 broker and descriptor to one already registered worlds owner.
 * Keep v1 tokens and commands entirely separate from the live JSON-RPC endpoint. */
export async function bindLegacyWorlds(owner, changed) {
  const manager = owner.legacyManager(changed)
  const broker = await serveWorlds()
  let socket, closing
  function close() {
    if (!closing) {
      socket?.terminate()
      closing = broker.close()
    }
    return closing
  }
  try {
    const { origin } = broker.url
    socket = new WebSocket(origin.replace('http:', 'ws:') + '/bridge/game', { origin })
    let position = -1
    function send(message) {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
    }
    function publish(force = false) {
      if (socket.bufferedAmount > 250000) return
      const { stateVersion } = owner
      if (!force && position === stateVersion) return
      send({ type: 'frame', frame: manager.frame() })
      position = stateVersion
    }
    socket.on('message', (bytes) => {
      try {
        const row = JSON.parse(bytes.toString('utf8'))
        if (row.type === 'pulse') return publish()
        if (row.type !== 'command') return
        const result = manager.dispatch(row.command, row.source === 'editor' ? 'editor' : 'cli')
        send({ type: 'reply', request: row.request, result })
        publish(true)
      } catch {
        socket.close(1011, 'World bridge unavailable')
      }
    })
    socket.on('error', () => socket.terminate())
    socket.once('close', () => void close())
    await once(socket, 'open')
    publish(true)
    return { file: broker.session, close }
  } catch (error) {
    await close()
    throw error
  }
}
