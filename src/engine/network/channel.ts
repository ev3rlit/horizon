import { z } from 'zod'
import { asIssue, err, issue, type EngineIssue, type Result } from '../result.js'
import type { Seconds } from '../composition/schema.js'
import type { Reply } from './schema.js'
import { decodeReply, type Transport, type NetworkEndpoint } from './transport.js'

/** Structural subset shared by WebSocket and RTCDataChannel. The host owns
 * the connection, including its opening, authentication and closing. */
export interface DataChannel extends Pick<EventTarget, 'addEventListener' | 'removeEventListener'> {
  readonly readyState: string | number
  readonly bufferedAmount: number
  send(data: string): void
}
const id = z.int().positive()
const request = z.strictObject({ id, body: z.unknown() })
const chunk = 8192,
  parts = 512,
  maxBytes = 4 * 1024 * 1024
const response = z.strictObject({
  id,
  part: z
    .int()
    .min(0)
    .max(parts - 1),
  total: z.int().positive().max(parts),
  text: z.string().max(chunk),
})
const serial = new WeakMap<DataChannel, number>()
function available(channel: DataChannel) {
  return channel.readyState === 1 || channel.readyState === 'open'
}
function raw(event: Event, limit: number) {
  const data = (event as MessageEvent).data
  if (typeof data !== 'string' || data.length > limit) return
  try {
    return JSON.parse(data) as unknown
  } catch {
    return
  }
}
function subscribe(channel: DataChannel, onMessage: (ev: Event) => void, onClose: () => void) {
  channel.addEventListener('message', onMessage)
  channel.addEventListener('close', onClose)
  channel.addEventListener('error', onClose)
  return () => {
    channel.removeEventListener('message', onMessage)
    channel.removeEventListener('close', onClose)
    channel.removeEventListener('error', onClose)
  }
}
const unavailable = () => err(issue('network.unavailable', { phase: 'effect' }))
const malformed = () => err(issue('network.format', { phase: 'validation' }))
type Waiting = { total?: number; pieces: Map<number, string>; finish: (result: Result<Reply>) => void }
export function channelTransport(channel: DataChannel, options: { timeout?: Seconds } = {}) {
  const delay = Math.ceil(
    z
      .number()
      .min(0.001)
      .max(86400)
      .parse(options.timeout ?? 1) * 1000,
  )
  const pending = new Map<number, Waiting>()
  let closed = false,
    buffered = 0
  function receive(event: Event) {
    const parsed = response.safeParse(raw(event, chunk * 6 + 256))
    if (!parsed.success) return
    const { id, part, total, text } = parsed.data
    const job = pending.get(id)
    if (!job) return
    if (part >= total || (job.total !== undefined && job.total !== total)) {
      job.finish(malformed())
      return
    }
    const previous = job.pieces.get(part)
    if (previous !== undefined) {
      if (previous !== text) job.finish(malformed())
      return
    }
    if (buffered + text.length > maxBytes * 2) {
      job.finish(err(issue('network.backpressure')))
      return
    }
    buffered += text.length
    job.total = total
    job.pieces.set(part, text)
    if (job.pieces.size === total) {
      const serialized = Array.from({ length: total }, (_, i) => job.pieces.get(i)).join('')
      try {
        job.finish(decodeReply(JSON.parse(serialized)))
      } catch {
        job.finish(malformed())
      }
    }
  }
  function dispose() {
    if (closed) return
    closed = true
    unsubscribe()
    for (const job of pending.values()) job.finish(err(issue('network.closed', { kind: 'cancelled' })))
  }
  const unsubscribe = subscribe(channel, receive, dispose)
  const transport: Transport = async (body, signal) => {
    if (closed) return err(issue('network.closed', { kind: 'cancelled' }))
    if (!available(channel)) return unavailable()
    if (pending.size >= 64 || channel.bufferedAmount >= maxBytes)
      return err(issue('network.backpressure'))
    if (signal.aborted) return err(issue('task.cancelled', { kind: 'cancelled' }))
    const id = (serial.get(channel) ?? 0) + 1
    serial.set(channel, id)
    return new Promise((resolve) => {
      const timer = setTimeout(() => finish(unavailable()), delay)
      function cancel() {
        finish(err(issue('task.cancelled', { kind: 'cancelled' })))
      }
      function finish(result: Result<Reply>) {
        const job = pending.get(id)
        if (!job) return
        pending.delete(id)
        for (const text of job.pieces.values()) buffered -= text.length
        signal.removeEventListener('abort', cancel)
        clearTimeout(timer)
        resolve(result)
      }
      pending.set(id, { pieces: new Map(), finish })
      signal.addEventListener('abort', cancel, { once: true })
      try {
        channel.send(JSON.stringify({ id, body }))
      } catch {
        finish(unavailable())
      }
    })
  }
  return Object.freeze({
    transport,
    get inFlight() {
      return pending.size
    },
    dispose,
  })
}

export function serveChannel(
  host: NetworkEndpoint,
  peer: string,
  channel: DataChannel,
  onError?: (error: EngineIssue) => void,
) {
  let closed = false,
    epoch: number | undefined
  function failed(error: unknown) {
    onError?.(asIssue(error, 'effect', 'network.unavailable'))
  }
  function leave(epoch: number) {
    const leaving = host.exchange(peer, { kind: 'leave', version: 1, session: host.session, epoch })
    if (!('ok' in leaving)) void leaving.catch(failed)
  }
  function receive(event: Event) {
    const parsed = request.safeParse(raw(event, 4096))
    if (!parsed.success) {
      onError?.(malformed().error)
      return
    }
    const { id, body } = parsed.data
    const response = host.exchange(peer, body)
    if ('ok' in response) reply(id, response)
    else void response.then((result) => reply(id, result), failed)
  }
  function reply(id: number, result: Result<Reply>) {
    if (closed) {
      // A join may commit after transport teardown. Release only that epoch.
      if (result.ok && result.value.kind === 'snapshot') leave(result.value.epoch)
      return
    }
    if (result.ok) {
      if (result.value.kind === 'snapshot') epoch = result.value.epoch
      else if (result.value.kind === 'left') epoch = undefined
    }
    let data = JSON.stringify(result)
    if (data.length > maxBytes) data = JSON.stringify(err(issue('network.messageTooLarge')))
    const total = Math.ceil(data.length / chunk)
    for (let part = 0; part < total; part++) {
      if (!available(channel) || channel.bufferedAmount >= maxBytes) {
        onError?.(issue('network.backpressure', { phase: 'effect' }))
        return
      }
      try {
        channel.send(
          JSON.stringify({ id, part, total, text: data.slice(part * chunk, (part + 1) * chunk) }),
        )
      } catch (error) {
        onError?.(asIssue(error, 'effect', 'network.unavailable'))
        return
      }
    }
  }
  function dispose() {
    if (closed) return
    closed = true
    unsubscribe()
    // A stale channel may close after the same peer has already rejoined.
    if (epoch !== undefined) leave(epoch)
  }
  const unsubscribe = subscribe(channel, receive, dispose)
  return Object.freeze({ dispose })
}
