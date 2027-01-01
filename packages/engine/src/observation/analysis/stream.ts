import { digest } from '../../cinematic/data.js'
import { mergePairs, pairs as pairStats } from '../math/moments.js'
import { type Source, reject, type XY } from './source.js'
import { readExtent, pairs, tiles, volume, type Window, type Box } from './windows.js'
import { merge, summarize } from './incremental.js'

export type StreamSource = Pick<Source, 'context' | 'stamp' | 'guard' | 'channel' | 'weighted'> & {
  pin(): {
    check(): void
    read(owned: Box, halo: number): Borrowed | Promise<Borrowed>
    release(): void
  }
}
type Borrowed = Window & { release?(): void }
export type Plan = {
  readonly tile: XY
  readonly edges: readonly number[]
  readonly offset: XY
  /** Bound the simultaneously active uncompressed window and pair buffers. */
  readonly byteLimit: number
  readonly manifest?: readonly string[]
}

function hashBytes(v: ArrayBufferView) {
  return digest(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))
}
/** Bind a detached chunk to its geometry and all its payloads. The enclosing manifest binds the source revision. */
export function checksum(block: Window) {
  return digest([
    block.grid,
    block.owned,
    block.read,
    hashBytes(block.values),
    hashBytes(block.validity),
    block.weights ? hashBytes(block.weights) : null,
  ])
}

function fragment(block: Window, offset: XY, measure: number) {
  const { values, weights, validity } = block
  const [[x, y], [x1, y1]] = block.owned
  const [[ox, oy], [ex, ey]] = block.read
  const width = ex - ox,
    height = ey - oy
  const mask = new Uint8Array(validity.length)
  let pending = 0,
    excluded = 0,
    unknown = 0
  for (let j = y; j < y1; j++)
    for (let i = x; i < x1; i++) {
      const k = (j - oy) * width + i - ox
      if (validity[k] === 3) pending++
      else if (validity[k] === 2) unknown++
      else if (validity[k] === 0 || weights?.[k] === 0) excluded++
      else mask[k] = 1
    }
  const selected = pairs(block, block, offset, { measure })
  const weight = weights ?? (measure === 1 ? undefined : new Float64Array(validity.length).fill(measure))
  const a = {
    width: Math.max(1, selected.count),
    height: 1,
    values: selected.count ? selected.left : [0],
    weight: selected.count ? selected.weights : [0],
  }
  const shifted = pairStats(a, { ...a, values: selected.count ? selected.right : [0] })
  return {
    grid: { values, width, height, mask, weight },
    shifted,
    pending,
    excluded,
    unknown,
    missingPairs: selected.pending,
    unknownPairs: selected.unknown,
  }
}
type Stats = ReturnType<typeof summarize>
type Part = {
  summary: Stats
  shifted: ReturnType<typeof pairStats>
  pending: number
  excluded: number
  unknown: number
  missingPairs: number
  unknownPairs: number
}

function combine(a: Part, b: Part): Part {
  return {
    summary: merge(a.summary, b.summary),
    shifted: mergePairs(a.shifted, b.shifted),
    pending: a.pending + b.pending,
    unknown: a.unknown + b.unknown,
    excluded: a.excluded + b.excluded,
    missingPairs: a.missingPairs + b.missingPairs,
    unknownPairs: a.unknownPairs + b.unknownPairs,
  }
}

function key(input: StreamSource) {
  return digest([input.context, input.channel, input.stamp, input.weighted])
}

/** Open a bounded 2D scan. Reductions and the one prior publication are private to this reader. */
export function open(source: StreamSource, definition: Plan) {
  const { tile, edges, offset, byteLimit, manifest } = structuredClone(definition)
  const { shape, step, measure } = source.context
  const layout = digest(source.context)
  const {
    weighted,
    channel: { precision },
  } = source
  if (!Number.isSafeInteger(byteLimit) || byteLimit <= 0) reject('budget')
  if (offset.length !== 2 || !offset.every(Number.isSafeInteger) || tile.length !== 2)
    reject('invalidGrid')
  const owners = tiles([[0, 0], shape], tile)
  const halo = Math.max(...offset.map(Math.abs))
  const footprint = measure === 'area' ? step[0] * step[1] : 1
  const reads = owners.map((box) => readExtent(source.context, box, halo))
  const working = reads.map(
    (read, i) =>
      volume(read) *
        ((source.channel.precision === 'f64' ? 8 : 4) +
          2 +
          (source.weighted || footprint !== 1 ? 8 : 0)) +
      volume(owners[i]) * 32,
  )
  if (working.some((n) => !Number.isSafeInteger(n) || n > byteLimit)) reject('budget')
  if (manifest && manifest.length !== owners.length) reject('corrupt')
  let cached = new Map<number, Part>()
  let stamp: string | undefined
  let previous: { stamp: string; value: Part } | undefined
  let active = false,
    closed = false
  function guard() {
    if (closed) reject('authority')
    source.guard()
    if (
      digest(source.context) !== layout ||
      weighted !== source.weighted ||
      precision !== source.channel.precision
    )
      reject('incompatible')
  }
  async function run(options: { signal?: AbortSignal; order?: readonly number[] } = {}) {
    guard()
    if (active) reject('busy')
    const order = options.order?.slice() ?? owners.map((_, i) => i)
    if (
      order.length !== owners.length ||
      new Set(order).size !== order.length ||
      order.some((i) => !Number.isSafeInteger(i) || i < 0 || i >= owners.length)
    )
      reject('coverage')
    const token = key(source)
    if (stamp !== token) {
      cached.clear()
      stamp = token
    }
    if (options.signal?.aborted) reject('cancelled')
    const lease = source.pin()
    let released = false
    active = true
    function check() {
      if (options.signal?.aborted) reject('cancelled')
      guard()
      lease.check()
      if (key(source) !== token) reject('revisionConflict')
    }
    try {
      const staged = new Map(cached),
        parts: Part[] = []
      const acquired: number[] = [],
        hits: number[] = []
      let peakBytes = 0
      for (const id of order) {
        check()
        const ready = cached.get(id)
        if (ready) {
          hits.push(id)
          parts[id] = ready
          continue
        }
        acquired.push(id)
        const block = await lease.read(structuredClone(owners[id]), halo)
        try {
          check()
          if (
            digest(block.grid) !== layout ||
            digest(block.owned) !== digest(owners[id]) ||
            digest(block.read) !== digest(reads[id]) ||
            !(block.validity instanceof Uint8Array) ||
            block.validity.length !== volume(reads[id]) ||
            block.validity.some((code) => code > 3) ||
            block.values.length !== block.validity.length ||
            (block.weights !== undefined &&
              (!(block.weights instanceof Float64Array) ||
                block.weights.length !== block.validity.length)) ||
            source.weighted !== !!block.weights ||
            (source.channel.precision === 'f64'
              ? !(block.values instanceof Float64Array)
              : !(block.values instanceof Float32Array))
          )
            reject('corrupt', id)
          peakBytes = Math.max(peakBytes, working[id])
          const ready = !block.validity.includes(3) && !block.validity.includes(2)
          if (ready && manifest && checksum(block) !== manifest[id]) reject('corrupt', id)
          const { grid, ...rest } = fragment(block, offset, footprint)
          parts[id] = { ...rest, summary: summarize(grid, edges) }
          if (ready) staged.set(id, parts[id])
        } finally {
          block.release?.()
        }
      }
      let level = parts
      while (level.length > 1) {
        const next: Part[] = []
        for (let i = 0; i < level.length; i += 2)
          next.push(level[i + 1] ? combine(level[i], level[i + 1]) : level[i])
        level = next
      }
      const value = level[0]
      check()
      released = true
      lease.release()
      guard()
      if (options.signal?.aborted) reject('cancelled')
      if (key(source) !== token) reject('revisionConflict')
      cached = staged
      const state =
        value.pending || value.missingPairs
          ? 'need'
          : value.unknown || value.unknownPairs
            ? 'partial'
            : 'ok'
      if (state === 'ok') previous = { stamp: token, value }
      return { state, stamp: token, acquired, hits, peakBytes, value: structuredClone(value) }
    } finally {
      active = false
      if (!released) lease.release()
    }
  }
  return {
    run,
    plan: () => structuredClone({ owners, reads, working }),
    current() {
      guard()
      return previous ? structuredClone(previous) : undefined
    },
    close() {
      closed = true
      cached.clear()
      previous = undefined
    },
  }
}
