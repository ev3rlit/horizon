// The CLI and MCP use the same operation names, constraints and IPC protocol.
// This file is loaded only by a child explicitly attached by the live host.
import { interfaceCallSchema } from 'everlight-engine/interface'

const summaries = {
  get: 'List available targets without an id. Supply a target id to read fields, units, goals, allowed actions and request references. Check availability separately from canSubmit.',
  request:
    'Read a request reference from the target without submitting or settling. Unknown means the outcome is unconfirmed, even if a goal is met.',
  events: 'Read authorized events after an optional cursor without acknowledging them.',
  run: 'Submit one action with its integer value and current basis. Assign a new in- identifier per activation and keep it on redelivery.',
  confirm:
    'As the original delegate, reconcile a pending request by reference without submitting another action.',
}
export const interfaceOperations = interfaceCallSchema.options.flatMap((schema) => {
  const { op: tag, ...shape } = schema.shape
  const op = tag.value
  if (op === 'list') return []
  if (op === 'get') shape.id = shape.id.optional()
  const kind = shape.ref ? 'interface-request' : op === 'events' ? 'interface-event' : 'interface'
  const verb = op === 'run' || op === 'confirm' ? op : 'get'
  return [{ kind, verb, op, shape, summary: summaries[op] }]
})

let sequence = 0
const unavailable = { ok: false, error: { code: 'interface.unavailable' } }

/** Forward one validated command only over the channel opened by the parent process. */
export async function exchangeInterface(op, args, readOnly) {
  const call = op === 'get' && args.id === undefined ? { op: 'list' } : { op, ...args }
  const parsed = interfaceCallSchema.safeParse(call)
  if (!parsed.success) return { ok: false, error: { code: 'schema.invalid' } }
  if (!process.connected || !process.send) return unavailable
  const id = ++sequence
  return new Promise((resolve) => {
    function finish(reply) {
      clearTimeout(timeout)
      process.off('message', receive)
      process.off('disconnect', disconnected)
      resolve(reply)
    }
    function disconnected() {
      finish(unavailable)
    }
    function receive(message) {
      if (message?.id === id && message.type === 'interface.reply') finish(message.reply)
    }
    const timeout = setTimeout(disconnected, 30_000)
    process.on('message', receive)
    process.once('disconnect', disconnected)
    try {
      process.send({ type: 'interface.call', id, call: parsed.data, readOnly }, (error) => {
        if (error) disconnected()
      })
    } catch {
      disconnected()
    }
  })
}
