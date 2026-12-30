/**
 * Borrow dedicated browser workers without shared memory or isolation requirements.
 * @module
 */
import { EngineFault, issue } from '../result.js'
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

/** Create a lazy browser CPU pool from a trusted module URL. */
export function webCpuPool(size: number, entry: URL): CpuPool {
  if (!(entry instanceof URL) || !['http:', 'https:', 'blob:', 'file:'].includes(entry.protocol))
    throw new EngineFault(issue('cpu.entry'))
  const url = new URL(entry.href)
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
export function serveWebCpuWorker(handlers: CpuHandlers): void {
  const handle = responder(handlers, (data, transfer) => self.postMessage(data, transfer))
  self.onmessage = ({ data }) => {
    void handle(data).catch((error) => {
      setTimeout(() => {
        throw error
      }, 0)
    })
  }
}
