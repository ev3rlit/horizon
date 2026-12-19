import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { err, ok, issue, asIssue, attempt, resultSchema, type Result } from '../result.js'
import { request, retry, task, timeout, runTask, type TaskOptions } from '../tasks.js'
import { seconds } from '../chrono/units.js'
import type { Seconds } from '../composition/schema.js'
import {
  replySchema,
  messageSchema,
  type WriteRequest,
  type Receipt,
  type Message,
  type Reply,
} from './schema.js'
import type { Replica } from './client.js'
/** Both the in-memory server and transactional rooms satisfy this port. */
export type NetworkEndpoint = {
  readonly session: string
  exchange(peer: string, message: unknown): Result<Reply> | Promise<Result<Reply>>
}

export type Transport = (message: Message, signal: AbortSignal) => Promise<Result<Reply>>
export type LinkOptions = { attempts?: number; deadline?: Seconds }
const result = resultSchema(replySchema)
const invalid = () => err(issue('network.response', { kind: 'rejection', phase: 'validation' }))
export function decodeReply(input: unknown): Result<Reply> {
  try {
    checkTree(input)
    return freeze(result.parse(input))
  } catch (error) {
    return err(asIssue(error, 'validation', 'network.response'))
  }
}
/** Each retry reuses the same sequence number and detached command body.
 * A join creates a new epoch and is never automatically retried. */
export function remote(
  client: Replica,
  transport: Transport,
  { attempts = 3, deadline = seconds(5) }: LinkOptions = {},
) {
  z.int().min(1).max(32).parse(attempts)
  const duration = timeout(deadline)
  const retryPolicy = attempts > 1 ? [retry(attempts, 'network.unavailable')] : []
  const once = task('network.session', duration)
  const poll = task('network.poll', duration, ...retryPolicy)
  const confirm = task('network.confirm', duration, ...retryPolicy)
  const reads = { poll, confirm }
  function invoke(message: Message, options?: TaskOptions) {
    const write = message.kind === 'command' || message.kind === 'act'
    const read = message.kind === 'poll' || message.kind === 'confirm'
    const specification = write
      ? task(
          'network.write',
          duration,
          request(message.session + '.' + message.epoch + '.' + message.sequence),
          ...retryPolicy,
        )
      : read
        ? reads[message.kind]
        : once
    return runTask<Reply>(
      specification,
      {
        mode: write ? 'idempotentWrite' : read ? 'read' : 'write',
        run: async ({ signal }) => {
          const response = decodeReply(await transport(message, signal))
          if (!response.ok) return response
          const packet = response.value
          if (
            packet.peer !== client.id ||
            (message.kind !== 'join' &&
              (message.epoch !== packet.epoch || message.session !== packet.session))
          )
            return invalid()
          return response
        },
      },
      options,
    )
  }
  async function synchronize(join: boolean, options?: TaskOptions) {
    const packet = attempt<Message>(() => (join ? { kind: 'join', version: 1 } : client.poll()))
    if (!packet.ok) return packet
    const result = await invoke(packet.value, options)
    if (!result.ok) return result
    const response = result.value
    if (response.kind !== 'snapshot' && (response.kind !== 'delta' || join)) return invalid()
    const applied = client.accept(response)
    if (!applied.ok && applied.error.code === 'network.baseline' && !join && client.online) {
      const full = await invoke(client.poll(true), options)
      if (!full.ok) return full
      if (full.value.kind !== 'snapshot') return invalid()
      return client.accept(full.value)
    }
    return applied
  }
  return Object.freeze({
    join: (options?: TaskOptions) => synchronize(true, options),
    sync: (options?: TaskOptions) => synchronize(false, options),
    async confirm(input: WriteRequest, options?: TaskOptions): Promise<Result<Receipt>> {
      const parsed = attempt(() => client.confirm(input), 'validation', 'network.confirm')
      if (!parsed.ok) return parsed
      const query = parsed.value
      const response = await invoke(query, options)
      if (!response.ok) return response
      if (!client.online || query.epoch !== client.epoch || query.session !== client.session)
        return err(issue('network.epoch', { kind: 'rejection' }))
      if (response.value.kind !== 'confirmation') return invalid()
      const { receipt } = response.value
      const { request } = query
      if (
        receipt.peer !== client.id ||
        receipt.session !== request.session ||
        receipt.epoch !== request.epoch ||
        receipt.sequence !== request.sequence
      )
        return invalid()
      return ok(receipt)
    },
    async send(input: WriteRequest, options?: TaskOptions): Promise<Result<Receipt>> {
      const parsed = attempt(
        () => {
          checkTree(input)
          return freeze(messageSchema.parse(input))
        },
        'validation',
        'network.command',
      )
      if (!parsed.ok) return parsed
      const cmd = parsed.value
      if (
        (cmd.kind !== 'command' && cmd.kind !== 'act') ||
        !client.online ||
        cmd.session !== client.session ||
        cmd.epoch !== client.epoch
      )
        return err(issue('network.epoch', { kind: 'rejection' }))
      const response = await invoke(cmd, options)
      if (!response.ok) return response
      if (response.value.kind !== 'receipt' || response.value.sequence !== cmd.sequence) return invalid()
      return ok(response.value)
    },
    async leave(options?: TaskOptions) {
      const packet = attempt(() => client.leave())
      if (!packet.ok) return packet
      const response = await invoke(packet.value, options)
      if (!response.ok) return response
      if (response.value.kind !== 'left' || client.epoch !== response.value.epoch) return invalid()
      client.disconnect()
      return ok(true)
    },
  })
}

async function readBody(input: Request | Response, limit: number) {
  if (!input.body) throw Error('요청 본문이 비어 있습니다.')
  const reader = input.body.getReader(),
    decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0,
    text = '',
    complete = false
  try {
    for (;;) {
      const item = await reader.read()
      if (item.done) {
        complete = true
        break
      }
      bytes += item.value.byteLength
      if (bytes > limit) throw RangeError('메시지 크기 제한을 초과했습니다.')
      text += decoder.decode(item.value, { stream: true })
    }
    return JSON.parse(text + decoder.decode()) as unknown
  } finally {
    if (!complete) await reader.cancel()
    reader.releaseLock()
  }
}
/** Use this after the host has resolved a request to an authenticated peer.
 * The engine never gets authority from the submitted body. */
export async function networkResponse(
  host: NetworkEndpoint,
  peer: string,
  request: Request,
): Promise<Response> {
  if (request.method !== 'POST')
    return Response.json(err(issue('network.method', { kind: 'rejection' })), { status: 405 })
  try {
    const message = await readBody(request, 4096)
    return Response.json(await host.exchange(peer, message), {
      headers: { 'cache-control': 'no-store' },
    })
  } catch {
    return Response.json(err(issue('network.format', { phase: 'validation', kind: 'rejection' })), {
      status: 400,
    })
  }
}
/** Construction is inert. A host-supplied endpoint is used only when an
 * explicit session operation is performed. */
export function httpTransport(
  endpoint: string,
  headers: Readonly<Record<string, string>> = {},
): Transport {
  const url = new URL(endpoint)
  if (!['http:', 'https:'].includes(url.protocol)) throw new TypeError('HTTP 주소를 지정하세요.')
  const options = { ...headers, 'content-type': 'application/json' }
  return async (message, signal) => {
    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        body: JSON.stringify(message),
        headers: options,
        signal,
        redirect: 'error',
      })
    } catch {
      return err(issue('network.unavailable', { phase: 'effect' }))
    }
    if (response.status >= 500) {
      await response.body?.cancel()
      return err(issue('network.unavailable', { phase: 'effect', context: { status: response.status } }))
    }
    try {
      const result = decodeReply(await readBody(response, 4 * 1024 * 1024))
      return !response.ok && result.ok ? invalid() : result
    } catch (error) {
      if (error instanceof TypeError) return err(issue('network.unavailable', { phase: 'effect' }))
      return err(issue('network.format', { phase: 'validation' }))
    }
  }
}
