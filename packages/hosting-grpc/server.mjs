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
  const active = new Set()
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
  server.addService(Environment.service, {
    openSession: unary(async ({ maxBytes: offered, ...request }) => {
      if (offered < maxBytes) return { ok: false, error: { code: 'training.messageLimit' } }
      const result = sessions.openSession(request)
      if (!result.ok) return result
      const value = { ...result.value, maxBytes }
      // The reply carries a new session ID and tokens. gRPC rejects oversized
      // responses after the handler returns, leaving the client unable to close them.
      let size
      try {
        size = Environment.service.OpenSession.responseSerialize(value).byteLength
      } catch (error) {
        await sessions.closeSession(value.session)
        throw error
      }
      if (size > maxBytes) {
        const closed = await sessions.closeSession(value.session)
        return closed.ok ? { ok: false, error: { code: 'training.messageLimit' } } : closed
      }
      active.add(value.session)
      return { ok: true, value }
    }),
    resetBatch: unary((input) => sessions.resetBatch(input)),
    stepBatch: unary((input) => sessions.stepBatch(input)),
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
        const releases = await Promise.all(Array.from(active, (s) => sessions.closeSession(s)))
        active.clear()
        if (releases.some((r) => !r.ok)) throw Error('training.release')
      })())
    },
  })
}
