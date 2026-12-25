import { readFileSync } from 'node:fs'
import type { RenderOptions } from '../../../../../packages/reference/src/render'
import { record, sha256, sourceHash, type RenderRecord } from '../../../../../scripts/reference/record'
import { stationIndex } from '../../../polar-relay/reference/index'
import { instanceData, type Station } from '../../../polar-relay/reference/instances'
import { runTiles, workerHeap } from './workers'

export type StationRecord = RenderRecord & {
  code: { polar: string; worker?: string }
  jobs: number
  workerHeap?: typeof workerHeap
}

export function workerHash() {
  return sha256(
    ['worker.mjs', 'workers.ts']
      .map((name) => sha256(readFileSync(new URL('./' + name, import.meta.url))))
      .join('\n'),
  )
}

/** Record a placed station. Several jobs share one film and trace its tiles in worker threads. */
export async function recordStation(
  station: Station,
  options: RenderOptions,
  spp: number,
  exposure: number,
  out: string,
  jobs = 1,
) {
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > 8) throw new RangeError('Expected 1 to 8 workers')
  const parallel = jobs > 1
  const report = await record(station.scene, options, [spp], exposure, out, {
    data: instanceData(station),
    triangles: station.triangles,
    index: () => stationIndex(station),
    code: {
      polar: sourceHash('examples/studio/polar-relay/reference'),
      ...(parallel && { worker: workerHash() }),
    },
    report: { jobs, ...(parallel && { workerHeap }) },
    ...(parallel && {
      trace: (level: number, storage: SharedArrayBuffer) =>
        runTiles(station, options, level, jobs, storage),
    }),
  })
  // The recorder copies the code digests and the extra fields above verbatim.
  return report as StationRecord
}
