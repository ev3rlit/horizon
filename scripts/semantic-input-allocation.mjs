// Read each V8 isolate in place. The CPU host deliberately keeps Worker handles private.
import { randomUUID } from 'node:crypto'
import { getHeapStatistics } from 'node:v8'
import {
  BroadcastChannel,
  getEnvironmentData,
  isMainThread,
  setEnvironmentData,
  threadId,
} from 'node:worker_threads'

const key = 'everlight.semantic-input.allocation'

function counter(value) {
  if (!Number.isSafeInteger(value) || value < 0)
    throw Error('A safe V8 total_allocated_bytes counter is required on every isolate')
  return value
}

function read() {
  return counter(getHeapStatistics().total_allocated_bytes)
}

// Measurements are cumulative deltas, including allocations that a GC has already reclaimed.
// The retained heap, external buffers and native allocations are different measurements.
export function allocationDelta(before, after) {
  const delta = (threadId, start, end) => {
    const bytes = counter(end) - counter(start)
    if (bytes < 0) throw Error('V8 allocation counter regressed')
    return { threadId, before: start, after: end, bytes }
  }
  const host = delta(0, before.host, after.host)
  if (before.workers.length !== after.workers.length) throw Error('Worker count changed')
  const workers = before.workers.map(({ threadId, value }, i) => {
    if (
      !Number.isSafeInteger(threadId) ||
      threadId <= (before.workers[i - 1]?.threadId ?? 0) ||
      threadId !== after.workers[i].threadId
    )
      throw Error('Allocation probe must use the same distinct workers at both boundaries')
    return delta(threadId, value, after.workers[i].value)
  })
  const allocatedBytes = counter(workers.reduce((sum, w) => sum + w.bytes, host.bytes))
  return { host, workers, allocatedBytes }
}

// Register before creating the pool. No messages travel over its work or result ports.
export function allocationMeter({ timeoutMs = 10000 } = {}) {
  if (!isMainThread) {
    const name = getEnvironmentData(key)
    if (!name) return
    const channel = new BroadcastChannel(name)
    channel.onmessage = ({ data }) => {
      if (data.kind === 'read')
        channel.postMessage({
          kind: 'reply',
          id: data.id,
          threadId,
          value: getHeapStatistics().total_allocated_bytes,
        })
    }
    channel.unref()
    return
  }

  read() // Fail before starting an exact run on an unsupported Node version.
  if (getEnvironmentData(key)) throw Error('An allocation meter is already active')
  const name = randomUUID()
  setEnvironmentData(key, name)
  const channel = new BroadcastChannel(name)
  channel.unref()
  let sequence = 0
  async function collect(count) {
    if (count === 0) return []
    if (channel.onmessage) throw Error('Concurrent allocation probes are not supported')
    const id = ++sequence
    const replies = new Map()
    let timer
    try {
      return await new Promise((resolve, reject) => {
        timer = setTimeout(
          () => reject(Error(`Allocation replies missing (${replies.size}/${count})`)),
          timeoutMs,
        )
        channel.onmessage = ({ data }) => {
          if (data.kind !== 'reply' || data.id !== id) return
          const { threadId, value } = data
          if (replies.has(threadId)) return reject(Error('Duplicate allocation reply'))
          replies.set(threadId, { threadId, value })
          if (replies.size === count)
            resolve([...replies.values()].sort((a, b) => a.threadId - b.threadId))
        }
        channel.postMessage({ kind: 'read', id })
      })
    } finally {
      clearTimeout(timer)
      channel.onmessage = null
    }
  }
  return {
    async snapshot(count) {
      if (!Number.isSafeInteger(count) || count < 0) throw Error('Invalid expected worker count')
      const workers = await collect(count)
      for (const worker of workers) counter(worker.value)
      return { workers, host: read() }
    },
    async finish(before) {
      // Exclude the host's request/response collection from its own delta.
      const host = read()
      const workers = await collect(before.workers.length)
      return allocationDelta(before, { host, workers })
    },
    close() {
      channel.close()
      if (getEnvironmentData(key) === name) setEnvironmentData(key, undefined)
    },
  }
}
