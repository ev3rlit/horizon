/**
 * Run installed CPU handlers on Node.js worker threads.
 * @module
 */
import { Worker, parentPort } from 'node:worker_threads'
import { EngineFault, issue } from '../result.js'
import { createCpuPool } from './internal.js'
import type { CpuPool } from './index.js'
import { responder, type CpuHandlers } from './endpoint.js'
import { MiB } from './wire.js'

/** Reserve at most size dedicated threads, started on first use of each slot. */
export function nodeCpuPool(size: number, entry: URL): CpuPool {
  if (!(entry instanceof URL) || entry.protocol !== 'file:') throw new EngineFault(issue('cpu.entry'))
  const url = new URL(entry.href)
  const source = /\.m?ts$/.test(url.pathname)
  return createCpuPool(size, 256 * MiB, (slot, receive, fail) => {
    // Register the source resolver before resolving relative .js imports on Node 24.
    const thread = new Worker(
      source
        ? new URL(
            'data:text/javascript,' +
              encodeURIComponent(
                'import { register } from ' +
                  JSON.stringify(import.meta.resolve('tsx/esm/api')) +
                  ';register();await import(' +
                  JSON.stringify(url.href) +
                  ')',
              ),
          )
        : url,
      { name: 'everlight-cpu-' + slot, execArgv: [] },
    )
    thread.on('message', receive)
    thread.on('messageerror', fail)
    thread.on('error', fail)
    thread.once('exit', fail)
    return {
      send(message, transfer) {
        thread.ref()
        thread.postMessage(message, transfer)
      },
      idle() {
        thread.unref()
      },
      async terminate() {
        await thread.terminate()
      },
    }
  })
}
/** Install the protocols supported by a trusted Node worker module. */
export function serveNodeCpuWorker(handlers: CpuHandlers): void {
  const port = parentPort
  if (!port) throw new EngineFault(issue('cpu.worker'))
  port.on(
    'message',
    responder(handlers, (data, transfer) => port.postMessage(data, transfer ?? [])),
  )
}
