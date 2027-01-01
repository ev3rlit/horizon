import type { HostContext, HostModule } from '../host/types'
import { fail } from '../ir/fault'
import { cross, normalize, splitPosition, subtract } from '../scene/math'
import type { Vec3 } from '../scene/types'
import * as points from './points'
import * as statistics from './statistics'
import * as voxel from './voxel'
import { ancestry } from './tile-medium'

const channels = ['coverage', 'color', 'slope'] as const
type Channel = (typeof channels)[number]
type Batch = Readonly<{
  block: points.Block
  mode: 'points' | 'surfels'
  /** Already matched to the observation. The tile covers this batch's local tangent frames. */
  statistics?: statistics.Tile
  /** Explicit channel ownership. By default all available channels supplement the batch. */
  filter?: readonly Channel[]
}>

/** Immutable views of selected pages. Replace changed blocks or tiles, never mutate their arrays. */
export type SampledFrame = Readonly<{
  /** Recheck a borrowed projection at selection and at its actual upload. */
  valid?: () => boolean
  points?: readonly Batch[]
  volume?: Readonly<{ block: voxel.Block; radiance: Vec3 }>
}>
export type SampledSource = SampledFrame | ((context: HostContext) => SampledFrame)

const stride = 24
const empty: readonly Batch[] = []
const zero: Vec3 = [0, 0, 0]
const rank = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
function selectedChannels(batch: Batch) {
  const { statistics: tile, filter } = batch
  const values = tile ? statistics.read(tile) : undefined
  if (filter === undefined) {
    if (tile && values?.coverage === null)
      fail('sampleStatistics', [tile.id], 'An empty measurement cannot determine coverage.')
    return values
  }
  if (!Array.isArray(filter) || new Set(filter).size !== filter.length)
    fail('sampleStatistics', ['filter'], 'Choose each statistical channel once.')
  for (const field of filter as readonly Channel[]) {
    if (!channels.includes(field) || values?.[field] == null)
      fail('sampleStatistics', ['filter', field], 'The requested channel is not measured.')
  }
  return {
    coverage: filter.includes('coverage') ? values?.coverage : undefined,
    slope: filter.includes('slope') ? values?.slope : undefined,
    color: filter.includes('color') ? values?.color : undefined,
  }
}

function ordered(batches: readonly Batch[]) {
  // Greater-equal depth accepts the last equal sample, so draw the smallest ID last.
  const sorted = batches
    .flatMap((batch) => {
      const { block, mode } = batch
      if (mode !== 'points' && mode !== 'surfels')
        fail('sampleMode', ['points'], 'Select either raw points or trusted surfels.')
      const filter = selectedChannels(batch)
      return block.samples.map((sample) => ({ block, sample, mode, filter }))
    })
    .sort((a, b) => rank(b.sample.id, a.sample.id))
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].sample.id === sorted[i - 1].sample.id)
      fail('sampleId', [sorted[i].sample.id], 'Select each source sample exactly once.')
  }
  return sorted
}

/** Decode sampled.owner by indexing this table with a little-endian unsigned token.
 * Keep the matching frame with the readback. Tokens have no meaning across selections. */
export function sampleIds(frame: SampledFrame): readonly (string | null)[] {
  return [null, ...ordered(frame.points ?? empty).map(({ sample }) => sample.id)]
}

function seed(id: string) {
  // Random placement only. A hash collision never aliases two identities.
  let n = 2166136261
  for (let i = 0; i < id.length; i++) n = Math.imul(n ^ id.charCodeAt(i), 16777619)
  return n >>> 0
}

function pack(batches: readonly Batch[]) {
  const items = ordered(batches)
  const data = new Float32Array(items.length * stride)
  const ints = new Int32Array(data.buffer)
  items.forEach(({ block, sample, mode, filter }, index) => {
    const offset = index * stride
    const { id, color, radius, normal, tangent, radii } = sample
    const { cell, local } = splitPosition(points.world(block, sample))
    if (cell.some((v) => v < -2147483648 || v > 2147483647))
      fail('sampleCell', [id], 'The sample is outside the signed camera grid.')
    const tint = filter?.color ?? color
    if (tint.some((v) => !(v >= 0 && v <= 1)))
      fail('sampleColor', [id], 'The deferred path requires linear reflectance in [0,1].')
    ints.set([...cell, seed(id)], offset)
    data.set([...local, radius, ...tint, filter?.coverage ?? 1], offset + 4)
    if (mode === 'surfels') {
      if (!normal || !tangent || !radii)
        fail('sampleBasis', [id], 'Provide measured orientation and radii for each surfel.')
      const n = normalize(normal, zero)
      const t = normalize(cross(cross(n, tangent), n), zero)
      if (Math.hypot(...t) === 0) fail('sampleBasis', [id], 'Degenerate surfel tangent frame.')
      data[offset + 7] = Math.max(...radii)
      data.set([...n, radii[0], ...t, radii[1]], offset + 12)
    }
    if (filter?.slope) {
      const { mean, covariance } = filter.slope
      data.set([...mean, covariance[0], covariance[2]], offset + 20)
    }
    if (
      (mode === 'surfels' && (!(data[offset + 15] > 0) || !(data[offset + 19] > 0))) ||
      !(data[offset + 7] > 0) ||
      data.subarray(offset + 4, offset + stride).some((v) => !Number.isFinite(v))
    )
      fail('sampleValue', [id], 'Sample data is not representable in a device record.')
  })
  return data
}

type Cached<T> = { source: T; generation: number | null }
type Selection = { frame: SampledFrame; points: readonly Batch[]; count: number; data?: Float32Array }
type State = {
  current?: Selection
  points?: Cached<readonly Batch[]>
  density?: Cached<voxel.Block> & { uploaded?: Float32Array }
}

// Match the WebGL storage texel (four words) on both devices. Merge short
// holes, then bound command overhead for fragmented or dense edits.
function ranges(now: Float32Array, before: Float32Array) {
  const spans: [number, number][] = []
  let end = -1,
    total = 0
  for (let i = 0; i < now.length; i++) {
    if (Object.is(now[i], before[i])) continue
    const lo = i - (i % 4),
      hi = Math.min(lo + 4, now.length)
    if (end >= 0 && lo - end <= 32) {
      spans[spans.length - 1][1] = hi
      total += hi - end
    } else {
      spans.push([lo, hi])
      total += hi - lo
    }
    if (spans.length > 64 || total * 2 >= now.length) return undefined
    end = hi
    i = hi - 1
  }
  return spans
}

const state = (c: HostContext) => c.state('view', (): State => ({}))
function sameChannels(a: Batch['filter'], b: Batch['filter']) {
  return a === b || (!!a && !!b && a.length === b.length && a.every((v) => b.includes(v)))
}
function same(a: readonly Batch[] | undefined, b: readonly Batch[]) {
  return (
    a === b ||
    (!!a &&
      a.length === b.length &&
      a.every(
        (x, i) =>
          x.block === b[i].block &&
          x.mode === b[i].mode &&
          x.statistics === b[i].statistics &&
          sameChannels(x.filter, b[i].filter),
      ))
  )
}

function select(context: HostContext, frame: SampledFrame) {
  if (frame.valid && !frame.valid()) fail('authority', ['sampled'], 'Expired projection.', {}, 'runtime')
  const s = state(context)
  const active = (id: string) => context.plan.resources.some((row) => row.resource.id === id)
  const surfaces = active('sampled.points')
  const batches = surfaces ? (frame.points ?? empty) : empty
  const count = batches.reduce((sum, b) => sum + b.block.samples.length, 0)
  const limit = context.device.capabilities.limits.storageBytes
  const volume = active('sampled.density') ? frame.volume : undefined
  const bytes = surfaces ? Math.max(1, count) * stride * 4 : 0
  if (bytes > limit || (volume && volume.block.density.byteLength > limit))
    fail(
      'sampleCapacity',
      ['sampled'],
      'Split the selection into smaller binding windows before drawing.',
      { pointBytes: bytes, densityBytes: volume?.block.density.byteLength ?? 0, limit },
      'runtime',
    )
  if (volume) {
    const { block: b, radiance } = volume
    if (
      !b.hasDensity ||
      b.size[0] + b.size[1] + b.size[2] > 4096 ||
      Math.fround(b.cellM) <= 0 ||
      b.size.some((extent) => !Number.isFinite(Math.fround(extent * b.cellM))) ||
      subtract(b.origin, context.camera.position).some((v) => !Number.isFinite(Math.fround(v))) ||
      radiance.some((x) => !(x >= 0 && x <= 65504))
    )
      fail(
        'sampleDensity',
        ['volume'],
        'Supply a finite extinction grid of at most 4096 crossed faces and non-negative half-float radiance.',
      )
    if (
      s.density?.source !== b &&
      (b.states.length !== b.density.length ||
        b.states.length !== b.size[0] * b.size[1] * b.size[2] ||
        b.states.some(
          (x, i) =>
            x >= voxel.unknown ||
            !Number.isFinite(b.density[i]) ||
            b.density[i] < 0 ||
            (x === voxel.empty && b.density[i] !== 0),
        ))
    )
      fail('sampleDensity', ['volume'], 'An unmeasured or unavailable cell is not empty space.')
  }
  const data = same(s.points?.source, batches) ? undefined : pack(batches)
  s.current = { frame, points: batches, count, data }
  return 1
}

function selected(c: HostContext) {
  // Host inputs are memoized for precisely one frame or planning probe, including retries.
  c.input('sampled.selection')
  const current = state(c).current!
  if (current.frame.valid && !current.frame.valid())
    fail('authority', ['sampled'], 'Expired projection.', {}, 'runtime')
  return current
}

/** Bind selected immutable point batches and one extinction grid to an Everlight renderer.
 * A dynamic source must be pure and readable during planning probes as well as live frames.
 * Only accepted uploads may be reused. Writes invalidate the prior cache even on frame rejection. */
export function sampledHost(source: SampledSource): HostModule {
  return {
    id: 'sampled',
    inputs: {
      'sampled.selection': (c) => select(c, typeof source === 'function' ? source(c) : source),
      'sampled.count': (c) => selected(c).count,
      'sampled.capacity': (c) => Math.max(1, selected(c).count),
      'sampled.invalidate': (c) => Number(!same(state(c).points?.source, selected(c).points)),
      'sampled.cells': (c) => selected(c).frame.volume?.block.density.length ?? 1,
      'sampled.size': (c) => selected(c).frame.volume?.block.size ?? zero,
      'sampled.cellM': (c) => selected(c).frame.volume?.block.cellM ?? 1,
      'sampled.origin': (c) => {
        const v = selected(c).frame.volume
        return v ? subtract(v.block.origin, c.camera.position) : zero
      },
      'sampled.radiance': (c) => selected(c).frame.volume?.radiance ?? zero,
    },
    operations: {
      'sampled.upload': (c) => {
        const selection = selected(c)
        const { points: batches, count, data } = selection
        const s = state(c)
        const generation = c.generation('sampled.points')
        c.measure('render.sampled.points', count)
        if (generation === s.points?.generation && same(s.points.source, batches)) return
        s.points = undefined
        const bytes = data ?? pack(batches)
        if (count) c.writeBuffer('sampled.points', 0, bytes)
        delete selection.data
        c.measure('render.sampled.pointBytes', bytes.byteLength)
        c.afterSubmit(() => {
          s.points = { source: batches, generation }
        })
      },
      'sampled.fill': (c) => {
        const block = selected(c).frame.volume?.block
        if (!block) return
        const s = state(c)
        const generation = c.generation('sampled.density')
        c.measure('render.sampled.cells', block.density.length)
        if (generation !== null && generation === s.density?.generation && block === s.density.source)
          return
        const prior = s.density
        const next = ancestry(block)
        const shadow = prior?.uploaded
        const matched =
          next?.parent &&
          prior &&
          generation !== null &&
          generation === prior.generation &&
          next.parent === ancestry(prior.source)?.identity &&
          shadow?.length === block.density.length
        const spans = matched && shadow ? ranges(block.density, shadow) : undefined
        s.density = undefined
        const writes = spans ?? [[0, block.density.length]]
        // A detached sampled() result is editable before submission. Compare
        // against the bytes actually accepted, independent of the caller's copy.
        const uploaded = next
          ? matched && shadow
            ? shadow
            : new Float32Array(block.density.length)
          : undefined
        let bytes = 0
        for (const [lo, hi] of writes) {
          const data =
            lo === 0 && hi === block.density.length ? block.density : block.density.subarray(lo, hi)
          c.writeBuffer('sampled.density', lo * 4, data)
          uploaded?.set(data, lo)
          bytes += data.byteLength
        }
        c.measure('render.sampled.densityBytes', bytes)
        c.measure('render.sampled.densityWrites', writes.length)
        c.afterSubmit(() => {
          s.density = { source: block, generation, uploaded }
        })
      },
    },
  }
}
