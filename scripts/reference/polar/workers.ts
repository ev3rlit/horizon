import { Worker } from 'node:worker_threads'
import { counters, type Counters } from '../../../src/reference/integrator'
import { stationIndex } from '../../../examples/studio/polar-relay/reference/index'
import type { Station } from '../../../examples/studio/polar-relay/reference/instances'
import { renderer, type RenderOptions } from '../../../src/reference/render'

type Task = {
  station: Station
  options: RenderOptions
  spp: number
  storage: SharedArrayBuffer
  queue: Int32Array
}

// Keep short-lived ray allocations from growing a large nursery in every
// isolate. The shared film and other external arrays do not count as V8 heap.
export const workerHeap = { maxOldGenerationSizeMb: 160, maxYoungGenerationSizeMb: 48 }

// Send the same compact geometry snapshot to each worker. Only the output
// and the next tile number are shared. Each worker owns its traversal state.
export function renderWorker({ station, options, spp, storage, queue }: Task) {
  const job = renderer(station.scene, options, () => stationIndex(station), storage)
  job.accumulate(spp, false, queue)
  return job.stats
}

export async function runTiles(
  station: Station,
  options: RenderOptions,
  spp: number,
  jobs: number,
  storage: SharedArrayBuffer,
) {
  const queue = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))
  const workerData: Task = { station, options, spp, storage, queue }
  const workers: Worker[] = []
  const total = counters()
  function run() {
    return new Promise<void>((resolve, reject) => {
      const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
        workerData,
        resourceLimits: workerHeap,
      })
      workers.push(worker)
      let done = false
      worker.once('error', reject)
      worker.once('message', (stats: Counters) => {
        total.camera += stats.camera
        total.shadow += stats.shadow
        total.bounce += stats.bounce
        total.rouletteTerminations += stats.rouletteTerminations
        total.maxScatter = Math.max(total.maxScatter, stats.maxScatter)
        done = true
      })
      worker.once('exit', (code) => {
        if (!done || code !== 0) reject(new Error('Tile worker exited with code ' + code))
        else resolve()
      })
    })
  }
  try {
    await Promise.all(Array.from({ length: jobs }, run))
    return total
  } catch (error) {
    await Promise.allSettled(workers.map((w) => w.terminate()))
    throw error
  }
}
