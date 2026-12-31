import { asIssue, EngineFault, issue } from '../result.js'
import {
  encode,
  encodeCheckpoint,
  receiver,
  transmit,
  ownership,
  headerSchema,
  type Header,
  type Send,
  type Kind,
} from './wire.js'

/** A trusted handler installed locally. Only its input and result cross the port. */
export type CpuHandler = (data: unknown, slot: number) => unknown | Promise<unknown>
/** Supported protocols for this deployment. */
export type CpuHandlers = Readonly<Partial<Record<Kind, CpuHandler>>>
const transfers = new WeakMap<object, ArrayBuffer[]>()
// Only the engine's execution worker produces validated advance trees. A custom
// handler may return the same phase with aliases that need structured clone.
const executionHandlers = new WeakSet<CpuHandler>()
export function registerExecutionHandler(handler: CpuHandler): CpuHandler {
  executionHandlers.add(handler)
  return handler
}
/** Give exclusive ownership of the result buffers to the receiving host. */
export function cpuTransfer<T>(value: T, transfer: ArrayBuffer[]): T {
  if (!value || typeof value !== 'object') throw new EngineFault(issue('cpu.transfer'))
  transfers.set(value, transfer)
  return value
}
export function responder(handlers: CpuHandlers, send: Send, reuse = false) {
  let receive = receiver()
  let owner: Header | undefined
  let negotiated = false,
    released = false
  let busy = false,
    last = 0
  return async (data: unknown) => {
    if (!data || typeof data !== 'object' || !('header' in data)) {
      if (owner) throw new EngineFault(issue('world.workerProtocol'))
      if (handlers.prediction) send(await handlers.prediction(data, 0))
      else send({ ok: false, error: issue('world.unsupported') })
      return
    }
    const header = headerSchema.parse(data.header)
    const domain = header.kind === 'resident' ? 'world' : 'execution'
    const invalid = () => new EngineFault(issue(domain + '.workerProtocol'))
    const order = owner ? ownership(header, owner) : 'next'
    if (order === 'past') return
    if (busy || order === 'invalid' || header.session !== header.leaseId) throw invalid()
    if (order === 'next') {
      if (header.phase !== 'hello' || (owner && !(negotiated && released))) throw invalid()
      // Wait for an entire new hello before changing the accepted identity.
    } else if (released || header.request <= last || header.phase === 'hello') throw invalid()
    const message = receive(data)
    if (!message) return
    const { header: h, value } = message
    if (h.phase === 'hello') {
      const wants =
        value !== null &&
        typeof value === 'object' &&
        Object.keys(value).length === 1 &&
        'reuse' in value &&
        value.reuse === 1
      if ((value !== null && !wants) || (owner && !wants)) throw invalid()
      negotiated = reuse && wants
      released = false
      owner = h
      receive = receiver()
    }
    busy = true
    last = h.request
    try {
      const handler = handlers[h.kind]
      if (!handler) throw new EngineFault(issue(domain + '.unsupported'))
      const result =
        h.phase === 'hello'
          ? { version: 1, kind: h.kind, ...(negotiated && { reuse: 1 }) }
          : await handler(value, h.slot)
      const reply = { ok: true, value: result }
      const transfer = result && typeof result === 'object' ? transfers.get(result) : undefined
      if (transfer) transfers.delete(result as object)
      const advance =
        h.kind === 'execution' &&
        h.phase === 'run' &&
        !transfer &&
        executionHandlers.has(handler) &&
        result !== null &&
        typeof result === 'object' &&
        'phase' in result &&
        result.phase === 'advance'
      const framed = advance || (h.kind === 'resident' && h.phase === 'checkpoint')
      const encoded = framed ? encodeCheckpoint(reply) : encode(reply)
      transmit(send, h, reply, encoded, transfer, h.chunkBytes, framed)
      if (h.phase === 'release') released = true
    } catch (error) {
      const reply = { ok: false, error: asIssue(error, 'effect', domain + '.workerProtocol') }
      transmit(send, h, reply, encode(reply))
    } finally {
      busy = false
    }
  }
}
