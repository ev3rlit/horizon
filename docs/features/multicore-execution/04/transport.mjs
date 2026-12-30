// A measurement adapter around the product lease, framing protocol and handlers.
// Header sizes are application bytes. Logical packet timings are side-band metadata.
import { createCpuPool } from 'engine-internal/cpu/internal.js'
import { now, us, check, equal } from './common.mjs'
const Thread = WEB ? Worker : (await import('node:worker_threads')).Worker
export const capacity = (WEB ? 128 : 256) * 1024 * 1024
export function transport(width) {
  let jobs = [],
    alive = 0,
    launched = 0,
    high = 0,
    verified = 0,
    audit = false,
    pending = 0
  const root = createCpuPool(width, capacity, (slot, receive, fail) => {
    const worker = new Thread(
      new URL('./worker.mjs', import.meta.url),
      WEB ? { type: 'module' } : { execArgv: [] },
    )
    alive++
    launched++
    let row
    const incoming = (data) => {
      const t = now()
      if (data.header.packet === 0) {
        const { range, start, end, grids } = data.trace
        verified += grids
        Object.assign(row, { range, start, end, received: t, reply: data.size, moved: data.moved ?? 0 })
      }
      receive(data)
      row.processed = now()
      row.portUs = (row.portUs ?? 0) + us(row.processed - t)
      row.receivedBytes = (row.receivedBytes ?? 0) + (data.chunk?.byteLength ?? data.size)
      if (row.receivedBytes === row.reply) pending--
    }
    if (WEB) {
      worker.onmessage = ({ data }) => incoming(data)
      worker.onerror = (e) => {
        e.preventDefault()
        fail(e)
      }
      worker.onmessageerror = fail
    } else {
      worker.on('message', incoming)
      worker.on('messageerror', fail)
      worker.on('error', fail)
      worker.once('exit', fail)
    }
    return {
      send(packet, transfer) {
        const { header: h, size } = packet
        if (h.packet === 0) {
          row = {
            slot,
            kind: h.kind,
            request: h.request,
            lease: h.leaseId,
            generation: h.ownerGeneration,
            phase: packet.value?.phase ?? h.phase,
            bytes: size,
            issued: now(),
          }
          jobs.push(row)
          pending++
          high = Math.max(high, root.inspect().bytes)
        }
        packet.audit = audit
        worker.postMessage(packet, transfer)
        row.sent = now()
      },
      async terminate() {
        await worker.terminate()
        alive--
      },
    }
  })
  const info = () => ({ alive, launched, high, verified, pending, ...root.inspect() })
  function sweep(start, end) {
    const events = jobs
    jobs = []
    const zero = performance.timeOrigin + start
    const timeline = [],
      receipts = []
    for (const job of events) {
      check(
        job.receivedBytes === job.reply && job.sent >= start && job.processed <= end,
        'packet boundary',
      )
      timeline.push([job.sent, 1], [job.received, 0, job])
      receipts.push([
        job.kind === 'resident' ? 0 : 1,
        job.slot,
        job.generation,
        job.lease,
        job.request,
        job.phase,
        job.range,
        job.bytes,
        job.reply,
        job.moved,
        us(job.issued - start),
        us(job.sent - start),
        us(job.start - zero),
        us(job.end - zero),
        us(job.received - start),
        us(job.processed - start),
        job.portUs,
      ])
    }
    timeline.sort((x, y) => x[0] - y[0] || y[1] - x[1])
    let active = 0,
      cursor = start,
      idle = 0,
      first = 0,
      last = 0
    for (const [t, out, job] of timeline) {
      if (out) {
        active++
        cursor = t
        continue
      }
      if (active) idle += Math.max(0, t - cursor)
      cursor = job.processed
      active--
    }
    if (events.length) {
      first = Math.min(...events.map((j) => j.issued)) - start
      last = Math.max(...events.map((j) => j.received)) - start
    }
    check(pending === 0 && active === 0, 'pending packet')
    const highNow = root.inspect().bytes
    high = Math.max(high, highNow)
    check(high <= capacity, 'capacity')
    return {
      packets: receipts,
      host: us(end - start - idle),
      front: us(first),
      untilReply: us(last - first),
      commit: us(end - start - last),
      managed: highNow,
    }
  }
  function reset() {
    jobs = []
    verified = 0
    check(pending === 0, 'outstanding')
  }
  async function close() {
    await root.close()
    equal(root.inspect(), { used: 0, pending: 0, bytes: 0, retiring: 0 }, 'pool.close')
    check(!pending && !alive, 'physical worker leak')
    return info()
  }
  return {
    root,
    info,
    close,
    sweep,
    reset,
    verify: (on) => {
      audit = on
    },
  }
}
