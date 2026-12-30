/**
 * Evaluate worlds in parallel on Node.js worker threads.
 * @module
 */
import { nodeCpuPool } from '../cpu/node.js'
import type { WorldPool } from './pool.js'
import { worldView } from './view.js'

/** Create an independently owned pool for predictions or resident sessions. */
export function nodeWorldPool(size: number, worker?: URL): WorldPool {
  const entry =
    worker ??
    new URL(import.meta.url.endsWith('.ts') ? './node-worker.ts' : './node-worker.js', import.meta.url)
  return worldView(nodeCpuPool(size, entry), size, true)
}
