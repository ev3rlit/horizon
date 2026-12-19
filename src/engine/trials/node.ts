import { Worker } from 'node:worker_threads'
import { EngineFault, issue } from '../result.js'
import type { TrialPool } from './dispatch.js'

/** Each worker owns one independent partition, including a single game
 * plan for all of its input records. Await exit on every path. */
export function nodeWorkers(size: number): TrialPool {
  return Object.freeze<TrialPool>({
    size,
    run(part, ctx, slot) {
      return new Promise((resolve, reject) => {
        const entry = new URL(
          import.meta.url.endsWith('.ts') ? './node-worker.ts' : './node-worker.js',
          import.meta.url,
        )
        // A file entry cannot inherit --input-type from a stdin/eval host.
        const fromString = process.execArgv.some(
          (a) => a === '--input-type' || a.startsWith('--input-type='),
        )
        const worker = new Worker(entry, {
          name: 'trials-' + slot,
          workerData: part,
          ...(fromString && { execArgv: entry.pathname.endsWith('.ts') ? ['--import', 'tsx'] : [] }),
        })
        ctx.defer(async () => {
          await worker.terminate()
        })
        worker.once('message', resolve)
        worker.once('messageerror', reject)
        worker.once('error', reject)
        worker.once('exit', (code) =>
          reject(new EngineFault(issue('worker.exit', { phase: 'effect', context: { code } }))),
        )
      })
    },
  })
}
