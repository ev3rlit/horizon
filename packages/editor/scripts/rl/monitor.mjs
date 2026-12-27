/** Private training observer and safe-point control service. @module */
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(new URL('../../../hosting-grpc/package.json', import.meta.url))
const grpc = require('@grpc/grpc-js')
const loader = require('@grpc/proto-loader')
const definition = loader.loadSync(fileURLToPath(new URL('./monitor.proto', import.meta.url)), {
  defaults: true,
  arrays: true,
  oneofs: true,
})
const { TrainingMonitor } = grpc.loadPackageDefinition(definition).everlight.editor.monitor.v1
const keys = ['runId', 'attemptId', 'trainerId', 'hostId', 'task', 'spaceSha', 'specSha']
const controlLimit = 8192
const eventLimit = 65536
const validId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 128

// Only advance through persisted data or an explicit gap. Acknowledgment never implies training.
function inbox(scope, publish) {
  let through = 0,
    bytes = 0
  const seen = new Map()
  const pending = new Map()
  const valid = (row) => ['runId', 'attemptId', 'trainerId', 'hostId'].every((k) => row[k] === scope[k])
  function next(message) {
    if (message.gap) {
      const { first, last, cause } = message.gap
      if (!first || first > last || first > through + 1) throw Error('invalid gap')
      if (last > through) {
        for (const seq of pending.keys()) if (seq <= last) throw Error('gap overlaps event')
        publish({ kind: 'Gap', first: through + 1, last, cause, seq: last, ...scope })
        through = last
      }
    } else if (message.event) {
      const { seq, json } = message.event
      if (!seq) throw Error('invalid sequence')
      const digest = createHash('sha256').update(json).digest('hex')
      if (seen.has(seq) || pending.has(seq)) {
        if ((seen.get(seq) ?? pending.get(seq).digest) !== digest) throw Error('conflicting event')
      } else {
        if (seq <= through || seen.size >= 8192) throw Error('invalid event')
        if (seq > through + 1 && (pending.size >= 16 || bytes + json.length > 524288)) {
          pending.clear()
          bytes = 0
          return { replay: { first: through + 1, last: seq } }
        }
        const row = JSON.parse(json)
        if (!valid(row) || row.seq !== seq || !validId(row.kind)) throw Error('wrong source')
        pending.set(seq, { row, digest, size: json.length })
        bytes += json.length
      }
    } else if (message.end) {
      if (message.end.lastProduced !== through || message.end.retained !== seen.size)
        throw Error('incomplete')
    } else throw Error('unexpected response')
    while (pending.has(through + 1)) {
      const seq = through + 1
      const { row, digest, size } = pending.get(seq)
      publish(row)
      seen.set(seq, digest)
      pending.delete(seq)
      bytes -= size
      through = seq
    }
    if (pending.size) return { replay: { first: through + 1, last: Math.min(...pending.keys()) - 1 } }
    return { ack: through }
  }
  return {
    next,
    get through() {
      return through
    },
  }
}

/** One loopback server per attempt. Pass config through an inherited pipe only. */
export async function createMonitor(options) {
  const {
    onState = () => {},
    onReceipt = () => {},
    onEvent = () => {},
    onDisconnect = () => {},
  } = options
  const scope = Object.fromEntries(keys.map((k) => [k, options[k]]))
  scope.trainerId ??= randomUUID()
  scope.hostId ??= randomUUID()
  if (!keys.every((k) => validId(scope[k]))) throw Error('invalid trainer identity')
  const credential = randomBytes(32)
  const nonces = new Set()
  const journal = inbox(scope, onEvent)
  const active = new Map()
  const proof = (side, stream, nonce) =>
    createHmac('sha256', credential).update([side, stream, nonce].join('/')).digest()
  const server = new grpc.Server({
    'grpc.max_receive_message_length': eventLimit,
    'grpc.max_send_message_length': controlLimit,
  })
  function bind(stream, call) {
    const control = stream === 'Control'
    let seenAt = Date.now(),
      closed = false
    const deadline = setInterval(() => {
      if (Date.now() - seenAt >= 3000) return reject(grpc.status.DEADLINE_EXCEEDED)
      if (control && active.get(stream) === call) send({ ping: true })
    }, 1000)
    if (!control) deadline.unref()
    const finish = () => {
      closed = true
      clearInterval(deadline)
      if (active.get(stream) === call) {
        active.delete(stream)
        onDisconnect(stream)
      }
    }
    function reject(code) {
      finish()
      if (!call.destroyed && !call.writableEnded)
        call.emit('error', Object.assign(Error('monitor stream rejected'), { code }))
    }
    function send(value) {
      if (call.writableLength >= 16) return reject(grpc.status.RESOURCE_EXHAUSTED)
      call.write(value)
    }
    call.on('error', finish)
    call.on('close', finish)
    call.on('cancelled', finish)
    call.on('end', () => {
      finish()
      call.end()
    })
    call.on('data', (message) => {
      if (closed) return
      try {
        if (control && TrainingMonitor.service.Control.requestSerialize(message).length > controlLimit)
          return reject(grpc.status.RESOURCE_EXHAUSTED)
        if (active.get(stream) !== call) {
          const h = message.hello
          if (
            !h ||
            !keys.every((k) => h[k] === scope[k]) ||
            h.major !== 1 ||
            h.minMinor > 0 ||
            !h.features.includes(stream) ||
            !validId(h.nonce) ||
            nonces.has(h.nonce) ||
            nonces.size >= 4096 ||
            h.proof.length !== 32 ||
            !timingSafeEqual(h.proof, proof('client', stream, h.nonce))
          )
            return reject(grpc.status.UNAUTHENTICATED)
          nonces.add(h.nonce)
          active.get(stream)?.end()
          active.set(stream, call)
          if (!control) clearInterval(deadline)
          send({
            welcome: {
              major: 1,
              minor: 0,
              feature: stream,
              ackThrough: journal.through,
              proof: proof('server', stream, h.nonce),
            },
          })
        } else if (control) {
          seenAt = Date.now()
          if (message.state) onState(message.state)
          else if (message.receipt) {
            const { commandId, status, state } = message.receipt
            if (!validId(commandId) || !state) throw Error('invalid receipt')
            onReceipt({ commandId, status, ...state })
          } else if (!message.pong) throw Error('invalid control response')
        } else send(journal.next(message))
      } catch {
        reject(grpc.status.INVALID_ARGUMENT)
      }
    })
  }
  server.addService(TrainingMonitor.service, {
    Observe: (call) => bind('Observe', call),
    Control: (call) => bind('Control', call),
  })
  const port = await new Promise((resolve, reject) =>
    server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (error, port) =>
      error ? reject(error) : resolve(port),
    ),
  )
  function issue(body) {
    const call = active.get('Control')
    if (
      !call ||
      call.destroyed ||
      !call.writable ||
      call.writableLength >= 16 ||
      TrainingMonitor.service.Control.responseSerialize(body).length > controlLimit
    )
      return false
    call.write(body)
    return true
  }
  return {
    config: { ...scope, address: '127.0.0.1:' + port, credential: credential.toString('hex') },
    get connected() {
      return active.has('Control')
    },
    command({ commandId, op, expectedRevision }) {
      return (
        validId(commandId) &&
        ['pause', 'resume', 'stop'].includes(op) &&
        Number.isInteger(expectedRevision) &&
        expectedRevision >= 0 &&
        expectedRevision <= 0xffffffff &&
        issue({
          command: {
            commandId,
            op,
            expectedRevision,
            runId: scope.runId,
            attemptId: scope.attemptId,
            trainerId: scope.trainerId,
          },
        })
      )
    },
    query(commandId) {
      return validId(commandId) && issue({ query: commandId })
    },
    async close() {
      server.forceShutdown()
      active.clear()
    },
  }
}
