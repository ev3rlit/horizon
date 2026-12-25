/**
 * Evaluate worlds in parallel on Node.js worker threads.
 * @module
 */
import { Worker } from 'node:worker_threads'
import { EngineFault, issue } from '../result.js'
import { worldPool, type WorldPool } from './pool.js'

export function nodeWorldPool(size: number): WorldPool {
  return worldPool(size, (index, receive, fail) => {
    const ts = import.meta.url.endsWith('.ts')
    const worker = new Worker(new URL(ts ? './node-worker.ts' : './node-worker.js', import.meta.url), {
      name: 'world-' + index,
      execArgv: ts ? ['--import', 'tsx'] : [],
    })
    worker.on('message', receive)
    worker.on('messageerror', fail)
    worker.on('error', fail)
    worker.once('exit', (code) =>
      fail(new EngineFault(issue('world.workerExit', { phase: 'effect', context: { code } }))),
    )
    return {
      send(message) {
        worker.ref()
        worker.postMessage(message)
      },
      idle() {
        worker.unref()
      },
      async terminate() {
        await worker.terminate()
      },
    }
  })
}
