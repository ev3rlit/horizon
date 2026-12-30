/**
 * Evaluate worlds in parallel on browser workers.
 * @module
 */
import { webCpuPool } from '../cpu/web.js'
import type { WorldPool } from './pool.js'
import { worldView } from './view.js'

/** Pass the bundled worlds/web-worker URL when the host rewrites module locations. */
export function webWorldPool(size: number, entry?: URL): WorldPool {
  return worldView(webCpuPool(size, entry ?? new URL('./web-worker.js', import.meta.url)), size, true)
}
