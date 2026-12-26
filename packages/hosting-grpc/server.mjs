/**
 * Bind the Everlight training session contract to a private loopback gRPC service.
 * @module
 */
import * as grpc from '@grpc/grpc-js'
import * as loader from '@grpc/proto-loader'
import { fileURLToPath } from 'node:url'

const definition = loader.loadSync(fileURLToPath(new URL('./training.proto', import.meta.url)), {
  defaults: true,
  arrays: true,
  longs: Number,
})
const { Environment } = grpc.loadPackageDefinition(definition).everlight.training.v1
const statuses = new Map([
  ['training.session', grpc.status.NOT_FOUND],
  ['training.missing', grpc.status.NOT_FOUND],
  ['training.expired', grpc.status.OUT_OF_RANGE],
  ['training.capacity', grpc.status.RESOURCE_EXHAUSTED],
  ['training.busy', grpc.status.FAILED_PRECONDITION],
  ['training.conflict', grpc.status.ALREADY_EXISTS],
  ['training.acquire', grpc.status.UNAVAILABLE],
  ['training.release', grpc.status.INTERNAL],
])

// The environment fixes both vector widths at OpenSession. Reserve the longest
// slot, counters, status and reason so a committed reply also fits GetResult.
// The full observation dominates every rejected or isolated row in protocol 1.
function replyRows({ session, space, tokens, limits }, maxBytes) {
  const encode = Environment.service.StepBatch.responseSerialize
  const uint32 = 0xffffffff
  const header = { session, request: uint32, status: 'completed', rows: [] }
  const slot = tokens.reduce((longest, t) => (t.slot.length > longest.length ? t.slot : longest), '')
  const maskWidth = space.seats.reduce((n, s) => n + s.actions.length, 0)
  const largest = {
    token: { slot, generation: uint32, episode: uint32, decision: uint32 },
    status: 'terminal',
    point: {
      observation: Array(space.fields.length).fill(1),
      mask: Array(maskWidth).fill(true),
      reward: 1,
      ticks: uint32,
      atUs: Number.MAX_SAFE_INTEGER,
      reason: 'decision',
    },
  }
  // A repeated protobuf message has the same encoded cost for every copy.
  const bytes = encode(header).byteLength
  const rowBytes = encode({ ...header, rows: [largest] }).byteLength - bytes
  return Math.min(limits.maxRows, Math.floor((maxBytes - bytes) / rowBytes))
}

const tooLarge = () => ({ ok: false, error: { code: 'training.messageLimit' } })

/** Start a unary environment endpoint on IPv4 loopback. Supply a dedicated TrainingSessions registry. */
export async function listenTraining(sessions, { port = 0, maxBytes = 65536 } = {}) {
  if (
    !Number.isSafeInteger(port) ||
    port < 0 ||
    port > 65535 ||
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > 0x7fffffff
  )
    throw RangeError('invalid training server options')
  const active = new Map()
  const server = new grpc.Server({
    'grpc.max_receive_message_length': maxBytes,
    'grpc.max_send_message_length': maxBytes,
  })
  function unary(method) {
    return async (call, done) => {
      if (call.cancelled) return
      try {
        const result = await method(call.request)
        if (result.ok) done(null, result.value)
        else {
          const details = result.error.code
          done({ code: statuses.get(details) ?? grpc.status.INVALID_ARGUMENT, details })
        }
      } catch {
        // Never relay internal exception text. A failure can follow a committed action.
        done({ code: grpc.status.UNAVAILABLE, details: 'training.unavailable' })
      }
    }
  }
  function batch(method) {
    return unary((input) => {
      const bound = active.get(input.session)
      if (bound !== undefined && input.rows.length > bound) return tooLarge()
      return sessions[method](input)
    })
  }
  server.addService(Environment.service, {
    openSession: unary(async ({ maxBytes: offered, ...request }) => {
      if (offered < maxBytes) return tooLarge()
      const result = sessions.openSession(request)
      if (!result.ok) return result
      const value = { ...result.value, maxBytes }
      // The reply carries a new session ID and tokens. gRPC rejects oversized
      // responses after the handler returns, leaving the client unable to close them.
      let size
      try {
        value.limits = { ...value.limits, maxRows: replyRows(value, maxBytes) }
        size =
          value.limits.maxRows > 0
            ? Environment.service.OpenSession.responseSerialize(value).byteLength
            : Infinity
      } catch (error) {
        await sessions.closeSession(value.session)
        throw error
      }
      if (size > maxBytes) {
        const closed = await sessions.closeSession(value.session)
        return closed.ok ? tooLarge() : closed
      }
      // Leave ordinary shape errors to the registry, which retains those replies.
      active.set(
        value.session,
        value.limits.maxRows < result.value.limits.maxRows ? value.limits.maxRows : undefined,
      )
      return { ok: true, value }
    }),
    resetBatch: batch('resetBatch'),
    stepBatch: batch('stepBatch'),
    getResult: unary((input) => sessions.getResult(input)),
    closeSession: unary(async ({ session }) => {
      const result = await sessions.closeSession(session)
      if (!result.ok) return result
      active.delete(session)
      return { ok: true, value: { released: result.value } }
    }),
  })
  const bound = await new Promise((resolve, reject) => {
    server.bindAsync('127.0.0.1:' + port, grpc.ServerCredentials.createInsecure(), (error, bound) => {
      if (error) reject(error)
      else resolve(bound)
    })
  })
  let stopping
  return Object.freeze({
    address: '127.0.0.1:' + bound,
    close() {
      return (stopping ??= (async () => {
        await new Promise((resolve, reject) =>
          server.tryShutdown((error) => (error ? reject(error) : resolve())),
        )
        const releases = await Promise.all(Array.from(active.keys(), (s) => sessions.closeSession(s)))
        active.clear()
        if (releases.some((r) => !r.ok)) throw Error('training.release')
      })())
    },
  })
}
