import { asIssue, EngineFault, issue } from '../result.js'
import { encode, encodeCheckpoint, receiver, transmit, type Send, type Kind } from './wire.js'

/** A trusted handler installed locally. Only its input and result cross the port. */
export type CpuHandler = (data: unknown, slot: number) => unknown | Promise<unknown>
/** Supported protocols for this deployment. */
export type CpuHandlers = Readonly<Partial<Record<Kind, CpuHandler>>>
const transfers = new WeakMap<object, ArrayBuffer[]>()
/** Give exclusive ownership of the result buffers to the receiving host. */
export function cpuTransfer<T>(value: T, transfer: ArrayBuffer[]): T {
  if (!value || typeof value !== 'object') throw new EngineFault(issue('cpu.transfer'))
  transfers.set(value, transfer)
  return value
}
export function responder(handlers: CpuHandlers, send: Send) {
  const receive = receiver()
  let busy = false,
    last = 0
  return async (data: unknown) => {
    if (!data || typeof data !== 'object' || !('header' in data)) {
      if (handlers.prediction) send(await handlers.prediction(data, 0))
      else send({ ok: false, error: issue('world.unsupported') })
      return
    }
    const message = receive(data)
    if (!message) return
    const { header: h, value } = message
    const domain = h.kind === 'resident' ? 'world' : 'execution'
    if (busy || h.request <= last) throw new EngineFault(issue(domain + '.workerProtocol'))
    busy = true
    last = h.request
    try {
      const handler = handlers[h.kind]
      if (!handler) throw new EngineFault(issue(domain + '.unsupported'))
      const result = h.phase === 'hello' ? { version: 1, kind: h.kind } : await handler(value, h.slot)
      const reply = { ok: true, value: result }
      const transfer = result && typeof result === 'object' ? transfers.get(result) : undefined
      if (transfer) transfers.delete(result as object)
      const encoded =
        h.kind === 'resident' && h.phase === 'checkpoint' ? encodeCheckpoint(reply) : encode(reply)
      transmit(send, h, reply, encoded, transfer)
    } catch (error) {
      const reply = { ok: false, error: asIssue(error, 'effect', domain + '.workerProtocol') }
      transmit(send, h, reply, encode(reply))
    } finally {
      busy = false
    }
  }
}
