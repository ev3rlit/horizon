import * as T from 'three/webgpu'
import { gpuPages, type Placement } from './gpu'
import { rangeSource } from './residency'
import { openDirectory } from './stream'
import type { Occluded } from './packed'

export type Batch = ReturnType<typeof directBatch>
export function directBatch(
  renderer: T.WebGPURenderer,
  url: string,
  capacity: number,
  options: { pages: number; reads: number; debug: boolean },
  material: T.NodeMaterial,
  invalidate: () => void,
  planes?: T.Plane[],
) {
  const group = new T.Group(),
    life = new AbortController(),
    read = rangeSource(url)
  let gpu: ReturnType<typeof gpuPages> | undefined
  const clip = planes?.map(() => new T.Vector4())
  const ready = openDirectory(read, life.signal).then(async (layout) => {
    life.signal.throwIfAborted()
    gpu = gpuPages(
      renderer,
      layout,
      read,
      capacity,
      options.pages,
      options.reads,
      material,
      options.debug,
      invalidate,
      clip,
    )
    await gpu.stream.ready
    life.signal.throwIfAborted()
    group.add(gpu.mesh)
    return layout
  })
  const previous: T.Matrix4[] = []
  const lastEye = new T.Vector3(NaN, NaN, NaN)
  const lastOrigin = new T.Vector3(NaN, NaN, NaN)
  const coefficients = new T.Vector4()
  let lastScale = 0,
    lastOrthographic = false,
    revision = -1,
    queued = false,
    closed = false
  let pending: Promise<void> | undefined
  let failure: Error | undefined
  // Rendering never waits for GPU counters. Coalesce feedback while the
  // camera moves and read the most recent submission once the queue clears.
  function feedback() {
    if (pending) {
      queued = true
      return
    }
    const current = gpu!
    pending = current
      .readDemand()
      .then((scores) => {
        if (closed) return
        current.stream.request(scores)
        if (!queued && !current.stream.stats.pending) invalidate()
      })
      .catch((e: Error) => {
        if (!closed) {
          failure = e
          invalidate()
        }
      })
      .finally(() => {
        pending = undefined
        if (queued && !closed) {
          queued = false
          feedback()
        }
      })
  }
  return {
    group,
    ready,
    capacity,
    roots: () => gpu!.roots(),
    exclude: (hidden: Occluded) => gpu!.exclude(hidden),
    get stats() {
      if (!gpu) return
      const { stream, stats } = gpu
      return {
        ...stream.stats,
        ...stats,
        bytes: stats.heap,
        clusters: stats.drawn,
        reason: '',
        raster: 'direct',
        pending: stream.stats.pending + Number(!!pending || revision !== stream.revision),
      }
    },
    update(rows: Placement[], eye: T.Vector3, origin: T.Vector3, focal: number, orthographic = false) {
      if (failure) throw failure
      if (!gpu || closed) return
      // These are survey-space planes. Express them in the same rebased
      // coordinates as the instance matrices, including the mirror view.
      let turned = false
      if (planes && clip) {
        for (let i = 0; i < planes.length; i++) {
          const plane = planes[i]
          const { x, y, z } = plane.normal
          coefficients.set(x, y, z, plane.distanceToPoint(origin))
          if (!clip[i].equals(coefficients)) {
            clip[i].copy(coefficients)
            turned = true
          }
        }
      }
      const changed =
        turned ||
        revision !== gpu.stream.revision ||
        lastOrthographic !== orthographic ||
        lastScale !== focal ||
        (focal !== 0 && !lastEye.equals(eye)) ||
        previous.length !== rows.length ||
        rows.some((r, i) => !previous[i].equals(r.matrix))
      // The indirect arguments and compact list remain valid until the
      // cut changes. A rebase alone still has to upload new matrices.
      if (!changed && lastOrigin.equals(origin)) return
      lastOrigin.copy(origin)
      gpu.submit(rows, eye, origin, focal, orthographic)
      if (changed) {
        lastOrthographic = orthographic
        lastScale = focal
        lastEye.copy(eye)
        revision = gpu.stream.revision
        previous.length = rows.length
        for (let i = 0; i < rows.length; i++) (previous[i] ??= new T.Matrix4()).copy(rows[i].matrix)
        feedback()
      }
    },
    async idle() {
      while (pending) await pending
      if (failure) throw failure
      await gpu?.stream.idle()
      life.signal.throwIfAborted()
    },
    dispose() {
      closed = true
      life.abort()
      if (gpu) gpu.dispose()
      else material.dispose()
      group.removeFromParent()
    },
  }
}
