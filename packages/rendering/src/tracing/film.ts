/** Pixel ownership, deterministic prefix extension, and storage independent of the GPU API. */
import { fail } from '../ir/fault'
import { journal, layout, stride, type TileStore } from './checkpoint'
export { tileEdge } from './checkpoint'
import type { Batch, Dispatch, Film, Tile } from './types'
import type { Policy } from './policy'

// At most four launches, each bounded by batchLimit, before control returns to the host.
export const bundleLimit = 4
export type Work = {
  signal?: AbortSignal
  authorize?: () => boolean
  store?: TileStore
  resume?: boolean
  onProgress?: (p: { tile: number; count: number; paths: number }) => void
}
export function guard(work: Work) {
  if (work.signal?.aborted || work.authorize?.() === false)
    fail('job.cancelled', ['tracing'], 'Observation no longer active')
}
const offsets = [0, 1, 2, 4, 5, 6, 8, 9, 10, 7, 11]
// Include reserved lanes. A nonfinite device write must never enter a saved prefix.
function finite(data: Float32Array) {
  for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i])) return false
  return true
}
function add(sums: Float32Array, chunk: Float32Array) {
  if (chunk.length * stride !== sums.length * 16 || !finite(chunk))
    fail('trace.overflow', ['batch'], 'Invalid device output')
  for (let o = 0, p = 0; o < chunk.length; o += 16, p += stride) {
    if (chunk[o + 3] !== 0) fail('trace.overflow', ['batch', o / 16], 'Ray traversal exceeded capacity')
    for (let j = 0; j < 11; j++) {
      const idx = p + j,
        v = chunk[o + offsets[j]],
        a = sums[idx],
        hi = Math.fround(a + v)
      sums[idx + 11] += a - hi + v
      sums[idx] = hi
    }
  }
  if (!finite(sums)) fail('trace.overflow', ['film'], 'Accumulator overflow')
}
function variance(sums: Float32Array, at: number, second: number, spp: number) {
  const total = (k: number) => sums[k] + sums[k + 11]
  const y = total(at) * 0.2126 + total(at + 1) * 0.7152 + total(at + 2) * 0.0722
  return Math.max(0, total(second) - (y * y) / spp) / (spp * (spp - 1))
}
export async function accumulate(
  width: number,
  height: number,
  key: string,
  policy: Policy,
  dispatch: Dispatch,
  work: Work,
  batchLimit: 1 | 8 = 8,
  origin?: { x: number; y: number },
) {
  const check = () => guard(work)
  check()
  if (work.resume && !work.store) fail('resume.missing', ['checkpoint'], 'Resume needs a film store')
  const tiles = layout(width, height),
    n = width * height
  const floats = (c = 1) => new Float32Array(n * c)
  const film: Film = {
    width,
    height,
    key,
    spp: policy.spp,
    paths: 0,
    emission: floats(3),
    direct: floats(3),
    indirect: floats(3),
    radiance: floats(3),
    varianceDirect: floats(),
    varianceIndirect: floats(),
    counts: new Uint32Array(n),
    normal: floats(3),
    albedo: floats(3),
    depth: floats(),
    instance: new Int32Array(n),
    material: new Int32Array(n),
    roughness: floats(),
  }
  const xyz = policy.motion ? floats(3) : undefined
  const { spp, seed, maxBounces } = policy
  const writer = await work.store?.open()
  try {
    const saved = writer && (await journal(writer, key, tiles, spp, !!work.resume, check))
    const saveAt = (count: number) =>
      saved && (count === spp || (!work.store?.wholeTiles && count % 16 === 0))
    // Resume incomplete tiles first. A short job can advance the durable prefix
    // before reading hundreds of megabytes of already completed samples.
    const ids = tiles.map((_, i) => i)
    if (saved && work.store?.wholeTiles)
      ids.sort((a, b) => +(saved.rows[a].count === spp) - +(saved.rows[b].count === spp))
    // Consecutive tiles may share a submission. A checkpoint always ends it,
    // so a stop after publication cannot launch work for a later prefix.
    function* schedule() {
      const limit = dispatch.bundle ? bundleLimit : 1
      let group: (Batch & { id: number; end: number })[] = []
      for (const id of ids) {
        const local = tiles[id]
        const tile = origin ? { ...local, x: local.x + origin.x, y: local.y + origin.y } : local
        let end = saved?.rows[id].count ?? 0
        let guides = true
        do {
          const first = guides ? 0 : end
          const count = guides ? 0 : Math.min(end || 1, batchLimit, spp - end)
          end += count
          group.push({ id, end, tile, seed, maxBounces, first, count, guides })
          if (group.length === limit || (saveAt(end) && (!guides || end === spp))) {
            yield group
            group = []
          }
          guides = false
        } while (end < spp)
      }
      if (group.length) yield group
    }
    function finish(tile: Tile, guide: Float32Array, sums: Float32Array) {
      const pixels = tile.width * tile.height
      for (let i = 0; i < pixels; i++) {
        const p = (tile.y + Math.floor(i / tile.width)) * width + tile.x + (i % tile.width),
          g = 16 * i,
          s = stride * i
        film.depth[p] = guide[g + 3]
        film.roughness[p] = guide[g + 7]
        film.instance[p] = guide[g + 8]
        film.material[p] = guide[g + 9]
        film.counts[p] = spp
        for (let c = 0; c < 3; c++) {
          const a = p * 3 + c
          film.normal[a] = guide[g + c]
          film.albedo[a] = guide[g + 4 + c]
          if (xyz) xyz[a] = guide[g + 12 + c]
          const j = s + c
          film.emission[a] = (sums[j] + sums[j + 11]) / spp
          film.direct[a] = (sums[j + 3] + sums[j + 14]) / spp
          film.indirect[a] = (sums[j + 6] + sums[j + 17]) / spp
          film.radiance[a] = film.emission[a] + film.direct[a] + film.indirect[a]
          if (!Number.isFinite(film.radiance[a]))
            fail('trace.overflow', ['film', p, c], 'Radiance overflow')
        }
        if (spp > 1) {
          film.varianceDirect[p] = variance(sums, s + 3, s + 9, spp)
          film.varianceIndirect[p] = variance(sums, s + 6, s + 10, spp)
          if (!Number.isFinite(film.varianceDirect[p]) || !Number.isFinite(film.varianceIndirect[p]))
            fail('trace.overflow', ['film', p], 'Variance overflow')
        }
      }
    }
    let current: { guide: Float32Array; sums: Float32Array } | undefined
    for (const batches of schedule()) {
      check()
      const prefix = saved && batches[0].guides ? await saved.read(batches[0].id) : undefined
      check()
      const results = dispatch.bundle ? await dispatch.bundle(batches) : [await dispatch(batches[0])]
      if (results.length !== batches.length)
        fail('trace.overflow', ['batch', batches[0].id], 'Incomplete device bundle')
      for (const [i, b] of batches.entries()) {
        check()
        const { id, count, end } = b
        const chunk = results[i]
        if (!(chunk instanceof Float32Array))
          fail('trace.overflow', ['batch', id], 'Missing device output')
        if (b.guides) {
          const pixels = b.tile.width * b.tile.height
          if (chunk.length !== 16 * pixels || !finite(chunk))
            fail('trace.overflow', ['guide', id], 'Invalid guide output')
          for (let g = 0; g < chunk.length; g += 16)
            if (chunk[g + 10] !== 0) fail('trace.overflow', ['guide', id], 'Guide traversal overflow')
          current = { guide: chunk, sums: prefix ?? new Float32Array(stride * pixels) }
        }
        if (!current) fail('trace.overflow', ['batch', id], 'Missing tile guide')
        if (!b.guides) {
          add(current.sums, chunk)
          film.paths += b.tile.width * b.tile.height * count
          if (saved && saveAt(end)) await saved.commit(id, end, current.sums)
          work.onProgress?.({ tile: id, count: end, paths: film.paths })
        }
        if (end === spp) {
          finish(tiles[id], current.guide, current.sums)
          current = undefined
        }
      }
    }
    check()
    return { film, xyz }
  } finally {
    await writer?.close()
  }
}
