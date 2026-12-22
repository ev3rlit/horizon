import { parse } from 'yaml'
import { err, issue, type Result } from '../../../../src/engine/result'
import type { WorldCommand, WorldFrame } from '../../../../src/engine/worlds'
import project from '../../../../examples/multi-world-runtime/project.yaml?raw'
import { standalone } from './model'

export type Connection = { state: 'local' | 'waiting' | 'live' | 'disconnected'; frame?: WorldFrame }
export type Client = {
  read(): Connection
  subscribe(listener: () => void): () => void
  send(cmd: WorldCommand): Promise<Result<unknown>>
  close(): void
}
const problem = (name: string) => err(issue('world.' + name, { phase: 'effect' }))

export function openClient(): Client {
  const listeners = new Set<() => void>()
  let current: Connection = { state: 'waiting' }
  function update(next: Connection) {
    current = next
    for (const listener of listeners) listener()
  }
  const source = {
    read: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  if (!document.querySelector('meta[name="everlight-live"]')) {
    const local = standalone(parse(project))
    const refresh = () => update({ state: 'local', frame: local.frame() })
    let previous = performance.now(),
      published = previous,
      raf = 0
    function tick(now: number) {
      if (now > previous) local.advance(Math.min(0.25, (now - previous) / 1000))
      previous = Math.max(previous, now)
      if (now - published >= 100) {
        refresh()
        published = now
      }
      raf = requestAnimationFrame(tick)
    }
    refresh()
    raf = requestAnimationFrame(tick)
    return {
      ...source,
      async send(cmd) {
        const response = local.dispatch(cmd)
        refresh()
        return response
      },
      close() {
        cancelAnimationFrame(raf)
        listeners.clear()
        local.close()
      },
    }
  }
  const url = new URL('/bridge/editor', location.href)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const socket = new WebSocket(url)
  const pending = new Map<number, (result: Result<unknown>) => void>()
  let sequence = 0
  function disconnect() {
    for (const finish of pending.values()) finish(problem('offline'))
    update({ state: 'disconnected' })
  }
  socket.onclose = disconnect
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    if (message.type === 'frame') update({ state: 'live', frame: message.frame })
    if (message.type === 'reply') pending.get(message.request)?.(message.result)
  }
  return {
    ...source,
    async send(command) {
      if (socket.readyState !== WebSocket.OPEN || current.state !== 'live') return problem('offline')
      const request = ++sequence
      return new Promise<Result<unknown>>((resolve) => {
        const timer = window.setTimeout(() => finish(problem('timeout')), 12000)
        function finish(result: Result<unknown>) {
          window.clearTimeout(timer)
          pending.delete(request)
          resolve(result)
        }
        pending.set(request, finish)
        socket.send(JSON.stringify({ type: 'command', command, request }))
      })
    },
    close() {
      listeners.clear()
      disconnect()
      socket.close()
    },
  }
}
