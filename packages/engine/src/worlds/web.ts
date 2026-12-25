/**
 * Evaluate worlds in parallel on browser workers.
 * @module
 */
import { EngineFault, issue } from '../result.js'
import { worldPool, type WorldPool, type JobMessage, type WorkerReply } from './pool.js'

// Keep the headless declaration build free of browser globals.
declare class Worker {
  constructor(url: URL, options: { type: 'module'; name: string })
  onmessage: (event: { data: WorkerReply }) => void
  onmessageerror: () => void
  onerror: (event: { message: string; preventDefault(): void }) => void
  postMessage(message: JobMessage): void
  terminate(): void
}

/** A bundler may supply its own URL for the exported web-worker entry. */
export function webWorldPool(size: number, entry?: URL): WorldPool {
  return worldPool(size, (index, receive, fail) => {
    const options = { type: 'module' as const, name: 'everlight-world-' + (index + 1) }
    const worker = entry
      ? new Worker(entry, options)
      : new Worker(new URL('./web-worker.js', import.meta.url), options)
    worker.onmessage = ({ data }) => receive(data)
    worker.onmessageerror = () =>
      fail(new EngineFault(issue('world.workerMessage', { phase: 'effect' })))
    worker.onerror = (event) => {
      event.preventDefault()
      fail(
        new EngineFault(
          issue('world.workerError', {
            phase: 'effect',
            message: event.message || 'Worker failed to load',
          }),
        ),
      )
    }
    return {
      send: (data) => worker.postMessage(data),
      async terminate() {
        worker.terminate()
      },
    }
  })
}
