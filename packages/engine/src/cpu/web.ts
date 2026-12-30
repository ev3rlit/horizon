/**
 * Borrow dedicated browser workers without shared memory or isolation requirements.
 * @module
 */
import { EngineFault, issue } from '../result.js'
import { allowsReuse, platformBindings, type Lifetime, type PlatformBinding } from './platform.js'
import { createCpuPool } from './internal.js'
import type { CpuPool } from './index.js'
import { responder, type CpuHandlers } from './endpoint.js'
import { MiB, type Send } from './wire.js'

type Endpoint = { onmessage: (event: { data: unknown }) => void; postMessage: Send }
declare class Worker {
  constructor(entry: URL, options: { type: 'module'; name: string })
  onmessage: Endpoint['onmessage']
  onerror: (e: { preventDefault(): void }) => void
  onmessageerror: (error: unknown) => void
  postMessage: Send
  terminate(): void
}
declare const self: Endpoint

function entryOf(entry: URL) {
  if (!(entry instanceof URL) || !['http:', 'https:', 'blob:', 'file:'].includes(entry.protocol))
    throw new EngineFault(issue('cpu.entry'))
  return new URL(entry.href)
}
const platform = platformBindings(
  'web',
  () => (typeof Worker === 'function' ? navigator.hardwareConcurrency : 0),
  128 * MiB,
  entryOf,
  webCpuPool,
)

/** Bind a trusted module URL to a policy host. Threads start on demand. */
export function workers(entry: URL, lifetime?: Lifetime): PlatformBinding {
  return platform.workers(entry, lifetime)
}
/** Share the capacity of an externally managed CPU pool. */
export function borrow(pool: CpuPool): PlatformBinding {
  return platform.borrow(pool)
}

/** Create a lazy browser CPU pool from a trusted module URL. */
export function webCpuPool(size: number, entry: URL): CpuPool {
  const url = entryOf(entry)
  return createCpuPool(size, 128 * MiB, (slot, receive, fail) => {
    const worker = new Worker(url, { type: 'module', name: 'everlight-cpu-' + (slot + 1) })
    worker.onmessage = ({ data }) => receive(data)
    worker.onmessageerror = fail
    worker.onerror = (e) => {
      e.preventDefault()
      fail(e)
    }
    return {
      send: (data, transfer) => worker.postMessage(data, transfer),
      async terminate() {
        worker.terminate()
      },
    }
  })
}
/** Install the protocols supported by the current dedicated worker. */
export function serveWebCpuWorker(handlers: CpuHandlers, lifetime?: Lifetime): void {
  const handle = responder(
    handlers,
    (data, transfer) => self.postMessage(data, transfer),
    allowsReuse(lifetime),
  )
  self.onmessage = ({ data }) => {
    void handle(data).catch((error) => {
      setTimeout(() => {
        throw error
      }, 0)
    })
  }
}
