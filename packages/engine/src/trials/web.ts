/**
 * Run trials in parallel on browser workers.
 * @module
 */
import { EngineFault, issue } from '../result.js'
import type { TrialPool } from './dispatch.js'

// Keep DOM types out of the headless package. Only this adapter starts a
// dedicated module worker, resolved by the bundler relative to this file.
declare class Worker {
  constructor(url: URL, options: { type: 'module'; name: string })
  onmessage: (event: { data: unknown }) => void
  onmessageerror: () => void
  onerror: (event: { message: string; preventDefault(): void }) => void
  postMessage(value: unknown): void
  terminate(): void
}

export function webWorkers(size: number): TrialPool {
  return Object.freeze<TrialPool>({
    size,
    run(part, ctx) {
      return new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./web-worker.js', import.meta.url), {
          type: 'module',
          name: 'everlight-trials',
        })
        ctx.defer(() => worker.terminate())
        worker.onmessage = (event) => resolve(event.data)
        worker.onmessageerror = () =>
          reject(new EngineFault(issue('worker.message', { phase: 'effect' })))
        worker.onerror = (event) => {
          event.preventDefault()
          reject(
            new EngineFault(
              issue('worker.error', { phase: 'effect', message: event.message || 'Worker load failed' }),
            ),
          )
        }
        worker.postMessage(part)
      })
    },
  })
}
