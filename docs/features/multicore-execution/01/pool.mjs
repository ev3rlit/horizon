import { check, now, us } from './common.mjs'
const threads = WEB ? null : await import('node:worker_threads')
export function serve(fn) {
  const slot = WEB ? Number(self.name) : threads.workerData
  const send = (msg, list) =>
    WEB ? self.postMessage(msg, list) : threads.parentPort.postMessage(msg, list)
  const receive = ({ seq, data }) => {
    try {
      const before = now()
      const { body, transfer } = fn(data, slot)
      const after = now()
      send(
        {
          seq,
          slot,
          body,
          begin: performance.timeOrigin + before,
          end: performance.timeOrigin + after,
          work: us(after - before),
          thread: WEB ? slot : threads.threadId,
        },
        transfer ?? [],
      )
    } catch (e) {
      send({ seq, slot, error: String(e.stack ?? e) })
    }
  }
  if (WEB) self.onmessage = (e) => receive(e.data)
  else threads.parentPort.on('message', receive)
}
export function pool(size) {
  let closed = false
  const lanes = Array.from({ length: size }, (_, slot) => {
    const url = new URL('./worker.mjs', import.meta.url)
    const w = WEB
      ? new Worker(url, { type: 'module', name: String(slot) })
      : new threads.Worker(url, { workerData: slot })
    let current,
      seq = 0
    const fail = (e) => {
      const job = current
      current = undefined
      job?.reject(e instanceof Error ? e : new Error(e.message ?? 'worker lost'))
    }
    const receive = (reply) => {
      if (!current || reply.seq !== current.seq || reply.slot !== slot)
        return fail(new Error('stale reply'))
      if (reply.error) return fail(new Error(reply.error))
      const job = current
      current = undefined
      job.resolve(reply)
    }
    if (WEB) {
      w.onmessage = (e) => {
        const start = now()
        const reply = e.data
        receive(reply)
        reply.handle = now() - start
      }
      w.onerror = w.onmessageerror = fail
    } else {
      w.on('message', receive)
      w.on('error', fail)
      w.on('exit', () => fail(new Error('exit')))
    }
    return {
      get busy() {
        return current !== undefined
      },
      call(data, transfer = []) {
        check(!current && !closed, 'busy or closed lane')
        return new Promise((resolve, reject) => {
          current = { seq: ++seq, resolve, reject }
          try {
            w.postMessage({ seq, data }, transfer)
          } catch (e) {
            fail(e)
          }
        })
      },
      async close() {
        fail(new Error('closed'))
        await w.terminate()
        check(!current, 'leak')
      },
    }
  })
  return {
    lanes,
    all(data) {
      return Promise.all(lanes.map((l, i) => l.call(typeof data === 'function' ? data(i) : data)))
    },
    async close() {
      closed = true
      await Promise.all(lanes.map((l) => l.close()))
    },
  }
}
export function overlaps(replies) {
  return replies.some((x, i) =>
    replies
      .slice(i + 1)
      .some((y) => x.begin < y.end && y.begin < x.end && x.end > x.begin && y.end > y.begin),
  )
}
