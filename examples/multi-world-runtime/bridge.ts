import type { WorldManager } from 'everlight-engine/worlds'

export function connectHost(
  manager: WorldManager,
  changed: (op: string) => void,
  pulse: () => void,
  offline: () => void,
) {
  if (!document.querySelector('meta[name="everlight-live"]')) return
  const url = new URL('/bridge/game', location.href)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const socket = new WebSocket(url)
  let last = 0
  function publish(now: number) {
    if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 250000 || now - last < 100)
      return
    socket.send(JSON.stringify({ type: 'frame', frame: manager.frame() }))
    last = now
  }
  socket.onopen = () => publish(performance.now())
  socket.onmessage = (event) => {
    const row = JSON.parse(event.data)
    if (row.type === 'pulse') {
      if (document.hidden) pulse()
      return
    }
    if (row.type !== 'command') return
    const result = manager.dispatch(row.command, row.source === 'editor' ? 'editor' : 'cli')
    if (result.ok && (row.command.op !== 'runtime' || row.command.request.verb === 'execute'))
      changed(row.command.op)
    socket.send(JSON.stringify({ type: 'reply', request: row.request, result }))
    last = -Infinity
    publish(performance.now())
  }
  socket.onclose = offline
  return {
    publish,
    close() {
      socket.onclose = null
      socket.close()
    },
  }
}
