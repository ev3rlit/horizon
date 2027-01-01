import { EngineFault, issue } from '../../result.js'

/** Half-open integer coordinates, varying fastest along the first axis. */
export type Box = readonly [readonly number[], readonly number[]]
export type Layout = {
  readonly shape: readonly number[]
  readonly step: readonly number[]
  readonly boundary: 'valid' | 'repeat' | 'clamp'
}
/** Read-only block of one pinned channel. Its provider owns the lifetime and coordinates. */
export type Window = {
  readonly grid: Layout
  readonly owned: Box
  readonly read: Box
  readonly values: Float32Array | Float64Array
  readonly validity: Uint8Array
  readonly weights?: Float64Array
}

function reject(code: string, field: string): never {
  throw new EngineFault(issue(code, { kind: 'rejection', phase: 'validation', path: ['window', field] }))
}

function validVector(a: readonly number[], n: number, min: number) {
  if (a.length !== n || a.some((x) => !Number.isSafeInteger(x) || x < min))
    reject('invalidGrid', 'dimensions')
}

/** Count cells and check all bounds and products before addressing a block. */
export function volume(box: Box) {
  const [lo, hi] = box
  if (!lo.length || lo.length !== hi.length) reject('invalidGrid', 'box')
  let count = 1
  for (let d = 0; d < lo.length; d++) {
    const size = hi[d] - lo[d]
    if (
      !Number.isSafeInteger(lo[d]) ||
      !Number.isSafeInteger(hi[d]) ||
      size <= 0 ||
      !Number.isSafeInteger((count *= size))
    )
      reject('invalidGrid', 'box')
  }
  return count
}

function contains(outer: Box, inner: Box) {
  return (
    outer[0].length === inner[0].length &&
    inner[0].every((x, d) => x >= outer[0][d] && inner[1][d] <= outer[1][d])
  )
}

function checkLayout(grid: Layout, owned: Box) {
  const { shape, step, boundary } = grid
  validVector(shape, owned[0].length, 1)
  const domain: Box = [shape.map(() => 0), shape]
  volume(domain)
  volume(owned)
  if (
    step.length !== shape.length ||
    step.some((x) => !(x > 0 && Number.isFinite(x))) ||
    !['valid', 'repeat', 'clamp'].includes(boundary) ||
    !contains(domain, owned)
  )
    reject('invalidGrid', 'owned')
}

function check(source: Window) {
  checkLayout(source.grid, source.owned)
  const n = volume(source.read)
  if (
    !contains(source.read, source.owned) ||
    source.values.length !== n ||
    source.validity.length !== n ||
    (source.weights && source.weights.length !== n)
  )
    reject('invalidGrid', 'buffer')
}

// The point array is private scratch space, never published.
function each(box: Box, visit: (point: readonly number[], index: number) => void) {
  const [lo, hi] = box
  const point = lo.slice()
  for (let i = 0; ; i++) {
    visit(point, i)
    let d = 0
    while (d < point.length && ++point[d] === hi[d]) {
      point[d] = lo[d]
      d++
    }
    if (d === point.length) break
  }
}

/** Partition an owned region in stable order. The last block on each axis can be shorter. */
export function tiles(region: Box, size: readonly number[]): Box[] {
  volume(region)
  validVector(size, region[0].length, 1)
  const shape = size.map((s, d) => Math.ceil((region[1][d] - region[0][d]) / s))
  const result: Box[] = []
  each([shape.map(() => 0), shape], (p) => {
    const lo = p.map((x, d) => region[0][d] + x * size[d])
    result.push([lo, lo.map((x, d) => Math.min(region[1][d], x + size[d]))])
  })
  return result
}

/** Extend only the read area. Clamp and repeat use virtual halo coordinates, valid clips to the source. */
export function readExtent(grid: Layout, owned: Box, halo: number | readonly number[] = 0): Box {
  checkLayout(grid, owned)
  const radius = typeof halo === 'number' ? grid.shape.map(() => halo) : halo
  validVector(radius, grid.shape.length, 0)
  const clip = grid.boundary === 'valid'
  const box: Box = [
    owned[0].map((x, d) => (clip ? Math.max(0, x - radius[d]) : x - radius[d])),
    owned[1].map((x, d) => (clip ? Math.min(grid.shape[d], x + radius[d]) : x + radius[d])),
  ]
  volume(box)
  return box
}

function resolve(x: number, n: number, boundary: Layout['boundary']) {
  if ((x >= 0 && x < n) || boundary === 'valid') return x
  if (boundary === 'clamp') return x < 0 ? 0 : n - 1
  const r = x % n
  return r < 0 ? r + n : r
}

function address(source: Window, point: readonly number[]) {
  const [lo, hi] = source.read
  const { shape, boundary } = source.grid
  let address = 0
  for (let d = point.length - 1; d >= 0; d--) {
    const n = shape[d]
    let x = point[d]
    if (x < 0 || x >= n) {
      if (boundary === 'valid') return -1
      if (x < lo[d] || x >= hi[d]) x = resolve(x, n, boundary)
    }
    if (x < lo[d] || x >= hi[d]) reject('missingHalo', 'read')
    address = address * (hi[d] - lo[d]) + x - lo[d]
  }
  return address
}

function status(source: Window, index: number) {
  const validity = source.validity[index]
  const weight = source.weights?.[index] ?? 1
  if (
    validity > 3 ||
    !Number.isFinite(weight) ||
    weight < 0 ||
    (validity === 1 && !Number.isFinite(source.values[index]))
  )
    reject('invalidGrid', 'sample')
  return weight === 0 ? 0 : validity
}

/** Make an owned copy of a spatial window. Excluded and unavailable values are never sampled. */
export function readWindow(source: Window, owned: Box, halo: number | readonly number[] = 0): Window {
  check(source)
  const read = readExtent(source.grid, owned, halo)
  if (!contains(source.owned, owned)) reject('invalidGrid', 'owned')
  const n = volume(read)
  const values = source.values instanceof Float32Array ? new Float32Array(n) : new Float64Array(n)
  const validity = new Uint8Array(n)
  const weights = source.weights ? new Float64Array(n) : undefined
  each(read, (p, i) => {
    const j = address(source, p)
    validity[i] = status(source, j)
    if (validity[i] === 1) values[i] = source.values[j]
    if (weights) weights[i] = source.weights![j]
  })
  return { grid: source.grid, owned, read, values, validity, ...(weights && { weights }) }
}

/** Convert physical displacement to cell offsets. Non-integral distances require explicit resampling. */
export function displacement(grid: Layout, distance: readonly number[]) {
  checkLayout(grid, [grid.shape.map(() => 0), grid.shape])
  if (distance.length !== grid.shape.length) reject('invalidGrid', 'distance')
  return distance.map((value, d) => {
    const x = value / grid.step[d],
      n = Math.round(x)
    if (
      !Number.isSafeInteger(n) ||
      Math.abs(x - n) > Math.min(1e-6, 8 * Number.EPSILON * Math.max(1, Math.abs(x)))
    )
      reject('incompatible', 'resampling')
    return n
  })
}

export type PairOptions = {
  readonly region?: Box
  readonly outsideRegion?: boolean
  readonly measure?: number
}

/** Emit each ordered pair exactly once, owned by its first sample. Offsets are in integer cells. */
export function pairs(a: Window, b: Window, offset: readonly number[], options: PairOptions = {}) {
  check(a)
  check(b)
  const { shape, step, boundary } = a.grid
  const measure = options.measure ?? 1
  if (!Number.isFinite(measure) || measure <= 0) reject('invalidGrid', 'measure')
  if (!!a.weights !== !!b.weights) reject('incompatible', 'measure')
  if (
    shape.length !== b.grid.shape.length ||
    boundary !== b.grid.boundary ||
    shape.some((n, d) => n !== b.grid.shape[d] || step[d] !== b.grid.step[d])
  )
    reject('incompatible', 'grid')
  validVector(offset, shape.length, Number.MIN_SAFE_INTEGER)
  if (options.region) checkLayout(a.grid, options.region)
  const size = volume(a.owned)
  const left = new Float64Array(size),
    right = new Float64Array(size)
  const weights = new Float64Array(size),
    indices = new Float64Array(size)
  const region = options.region ?? a.owned
  const q = Array<number>(shape.length)
  const colocated = offset.every((x) => x === 0)
  let count = 0,
    excluded = 0,
    unknown = 0,
    pending = 0,
    outside = 0
  each(a.owned, (p) => {
    let global = 0
    for (let d = p.length - 1; d >= 0; d--) {
      q[d] = p[d] + offset[d]
      if (!Number.isSafeInteger(q[d])) reject('invalidGrid', 'offset')
      const target = resolve(q[d], shape[d], boundary)
      if (
        p[d] < region[0][d] ||
        p[d] >= region[1][d] ||
        (options.outsideRegion === false && (target < region[0][d] || target >= region[1][d]))
      ) {
        outside++
        return
      }
      global = global * shape[d] + p[d]
    }
    const i = address(a, p),
      j = address(b, q)
    if (j < 0) {
      outside++
      return
    }
    const x = status(a, i),
      y = status(b, j)
    if (!x || !y) {
      excluded++
      return
    }
    if (x === 3 || y === 3) {
      pending++
      return
    }
    if (x === 2 || y === 2) {
      unknown++
      return
    }
    if (a.weights && b.weights && colocated && a.weights[i] !== b.weights[j])
      reject('incompatible', 'measure')
    indices[count] = global
    left[count] = a.values[i]
    right[count] = b.values[j]
    weights[count] = a.weights?.[i] ?? measure
    count++
  })
  return {
    left: left.subarray(0, count),
    right: right.subarray(0, count),
    weights: weights.subarray(0, count),
    indices: indices.subarray(0, count),
    count,
    excluded,
    unknown,
    pending,
    outside,
  }
}
