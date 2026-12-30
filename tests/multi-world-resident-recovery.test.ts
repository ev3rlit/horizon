import assert from 'node:assert/strict'
import test from 'node:test'
import { Worker } from 'node:worker_threads'
import { createCpuPool } from '../packages/engine/src/cpu/internal.js'
import { encode } from '../packages/engine/src/cpu/wire.js'
import { asWorldPool } from '../packages/engine/src/worlds/index.js'
import { recoveryCases, type Intercept } from './multi-world-resident-recovery.cases.js'
type Response = Parameters<Intercept>[0]

// Hold or discard real worker replies at deterministic protocol boundaries.
// The coordinator sees the exact same messages and failures as in deployment.
function ports(size: number) {
  let intercept: Intercept = (_, send) => send()
  const entry = new URL('../packages/engine/src/worlds/node-worker.ts', import.meta.url)
  const loader =
    'import { register } from ' +
    JSON.stringify(import.meta.resolve('tsx/esm/api')) +
    ';register();await import(' +
    JSON.stringify(entry.href) +
    ')'
  const root = createCpuPool(size, 256 * 1024 * 1024, (_, receive, fail) => {
    const thread = new Worker(new URL('data:text/javascript,' + encodeURIComponent(loader)), {
      execArgv: [],
    })
    thread.on('message', (packet: Response) => {
      intercept(
        packet,
        () => {
          if (!packet.chunk) packet.size = encode(packet.value).size
          receive(packet)
        },
        () => {
          void thread.terminate()
        },
      )
    })
    thread.once('exit', fail)
    thread.once('error', fail)
    return {
      send(message, transfer) {
        thread.postMessage(message, transfer)
      },
      async terminate() {
        await thread.terminate()
      },
    }
  })
  return {
    pool: asWorldPool(root),
    root,
    route(hook?: Intercept) {
      intercept = hook ?? ((_, send) => send())
    },
  }
}

recoveryCases(test, assert, ports)
