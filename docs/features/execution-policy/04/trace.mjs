// Side-band probes observe public workers. The engine bundle receives ordinary packets.
import { check } from '../../multicore-execution/04/common.mjs'
export const now = performance.now.bind(performance)
const origin = performance.timeOrigin
export const spans = []
export function observe(adapter) {
  return {
    ...adapter,
    compute(job) {
      const t = now()
      const r = adapter.compute(job)
      spans.push([job.work, job.config.id ?? job.config.index, t, now()])
      return r
    },
  }
}

// Capture the product's own wall-clock samples (unrounded). Calling the bound
// native clock above keeps observation timestamps out of the learning stream.
export function instrument(Thread, inspect) {
  let stamps = [],
    packets = [],
    current = new Map(),
    identities = new WeakMap(),
    created = 0,
    ended = 0
  const events = []
  let high = 0
  const original = Object.getOwnPropertyDescriptor(performance, 'now')
  Object.defineProperty(performance, 'now', {
    configurable: true,
    value: () => {
      const t = now()
      stamps.push(t)
      return t
    },
  })
  const snapshot = () => {
    const value = inspect()
    high = Math.max(high, value.bytes)
    return { ...value, live: created - ended }
  }
  const enter = (worker) => {
    if (identities.has(worker)) return identities.get(worker)
    const id = ++created
    identities.set(worker, id)
    events.push([id, 'spawn', now()])
    const receive = (data) => {
      const t = now(),
        p = current.get(id)
      const h = data.header
      check(
        p &&
          p.received === undefined &&
          p.slot === h.slot &&
          p.request === h.request &&
          p.generation === h.ownerGeneration &&
          p.lease === h.leaseId &&
          p.kind === h.kind &&
          p.op === h.phase &&
          p.replyParts++ === h.packet,
        'unpaired reply',
      )
      if (h.packet === 0) {
        p.reply = data.size
        p.moved = data.moved ?? 0
        const trace = data.trace
        if (trace) {
          const offset = trace.origin - origin
          p.phase = trace.phase
          p.start = trace.start + offset
          p.end = trace.end + offset
          p.count = trace.count
          if (trace.ids) p.ids = trace.ids
          if (trace.compute?.length)
            p.compute = trace.compute.map(([op, n, a, b]) => [op, n, a + offset, b + offset])
        } else check(h.phase === 'hello', 'missing handler timing')
      }
      p.replyBytes += data.chunk?.byteLength ?? data.size
      if (p.replyBytes === p.reply) {
        p.received = t
        p.mark = stamps.length
        current.delete(id)
      }
    }
    if (WEB) worker.addEventListener('message', (e) => receive(e.data))
    else {
      worker.prependListener('message', receive)
      worker.once('exit', () => exit(worker))
    }
    return id
  }
  function exit(worker) {
    ended++
    events.push([identities.get(worker), 'exit', now()])
  }
  const send = (worker, payload, post) => {
    const id = identities.get(worker) ?? enter(worker)
    const { header: h, size } = payload
    if (!h.packet) {
      check(!current.has(id), 'two outstanding requests')
      const info = inspect()
      high = Math.max(high, info.bytes)
      const p = {
        worker: id,
        slot: h.slot,
        generation: h.ownerGeneration,
        lease: h.leaseId,
        request: h.request,
        kind: h.kind,
        op: h.phase,
        phase: h.phase,
        bytes: size,
        requestParts: 0,
        replyParts: 0,
        replyBytes: 0,
        managed: info.bytes,
        used: info.used,
        issued: now(),
      }
      packets.push(p)
      current.set(id, p)
    }
    const row = current.get(id)
    check(row.requestParts++ === h.packet, 'packet ordinal')
    post()
    row.sent = now()
  }
  const nativePost = Thread.prototype.postMessage
  function postMessage(packet, ...rest) {
    return send(this, packet, () => nativePost.call(this, packet, ...rest))
  }
  if (WEB) {
    globalThis.Worker = class extends Thread {
      constructor(...args) {
        super(...args)
        enter(this)
      }
      postMessage(...args) {
        return postMessage.apply(this, args)
      }
      terminate() {
        super.terminate()
        exit(this)
      }
    }
  } else {
    process.on('worker', enter)
    Thread.prototype.postMessage = postMessage
  }
  return {
    snapshot,
    events,
    marks: () => stamps,
    start() {
      stamps = []
      packets = []
      spans.length = 0
    },
    end() {
      check(current.size === 0, 'undrained packets')
      const part = { packets }
      if (spans.length) part.compute = spans.slice()
      return part
    },
    finish() {
      if (original) Object.defineProperty(performance, 'now', original)
      else delete performance.now
      if (WEB) globalThis.Worker = Thread
      else {
        process.off('worker', enter)
        Thread.prototype.postMessage = nativePost
      }
      check(ended === created, 'worker still live ' + [ended, created])
      return { created, ended, high, events }
    },
  }
}
