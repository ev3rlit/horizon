import { field, type VolumeField } from '../engine'
import type { Ray } from '../far/space/brick'
import type { Vec3 } from '../scene/types'
import { fail } from '../ir/fault'
import { envelope, unpack, ray, vec } from './domains/codec'

/** Cells occupy half-open boxes, in metres. Extinction is in reciprocal metres.
 * Neither a finite extinction nor an occupied cell certifies a surface hit. */
export const empty = 0,
  occupied = 1,
  unknown = 2,
  unavailable = 3
export type State = typeof empty | typeof occupied | typeof unknown | typeof unavailable
export type Grid = Readonly<{ origin: Vec3; size: Vec3; cellM: number }>
export type Block = Grid &
  Readonly<{
    states: Uint8Array
    density: Float32Array
    hasDensity: boolean
  }>
type Source = Grid & Readonly<{ states?: ArrayLike<number>; density?: ArrayLike<number> }>
function count({ origin, size, cellM }: Grid) {
  vec(origin)
  vec(size)
  const n = size[0] * size[1] * size[2]
  if (!(
    Number.isFinite(cellM) &&
    cellM > 0 &&
    Number.isSafeInteger(n) &&
    size.every(
      (v, i) =>
        Number.isSafeInteger(v) &&
        v > 0 &&
        Number.isFinite(origin[i] + v * cellM) &&
        origin[i] + cellM > origin[i],
    )
  ))
    fail('voxelGrid', [], 'Invalid block dimensions, origin or resolution.')
  return n
}

export function block(source: Source): Block {
  const { states, density, origin, size, cellM } = source
  const n = count(source)
  if ((!states && !density) || (states && states.length !== n) || (density && density.length !== n))
    fail('voxelGrid', [], 'Provide one state or extinction coefficient per cell.')
  const mask = new Uint8Array(n)
  const extinction = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const value = density ? density[i] : 0
    const state = states ? states[i] : value > 0 ? occupied : empty
    if (
      !Number.isInteger(state) ||
      state < 0 ||
      state > 3 ||
      !Number.isFinite(value) ||
      value < 0 ||
      !Number.isFinite(Math.fround(value)) ||
      (value > 0 && (state !== occupied || Math.fround(value) === 0))
    )
      fail('voxelValue', [i], 'Invalid cell state or extinction.')
    mask[i] = state
    extinction[i] = value
  }
  return {
    origin: vec(origin),
    size: vec(size),
    cellM,
    states: mask,
    density: extinction,
    hasDensity: density !== undefined,
  }
}

/** Sample a continuous scalar field once per cell centre, never at shared faces.
 * This conversion certifies samples, not an upper bound on subcell variation. */
export function sample(source: VolumeField, grid: Grid, at?: number) {
  if (!['1/m', 'm^-1'].includes(source.unit))
    fail('voxelUnit', ['unit'], 'Expected extinction in reciprocal metres.')
  const f = field.scalar(source)
  const density = new Float64Array(count(grid))
  const [x, y, z] = grid.origin
  const [w, h, d] = grid.size
  let j = 0
  for (let c = 0; c < d; c++)
    for (let b = 0; b < h; b++)
      for (let a = 0; a < w; a++) {
        density[j++] = field.sample(
          f,
          [x + (a + 0.5) * grid.cellM, y + (b + 0.5) * grid.cellM, z + (c + 0.5) * grid.cellM],
          at,
        )
      }
  return block({ ...grid, density })
}

/** An occupied child implies possible occupancy only. Unknown and unavailable
 * are kept separate so missing data can be scheduled without inventing emptiness. */
export function occupancy(b: Block, min: Vec3 = [0, 0, 0], end: Vec3 = b.size) {
  vec(min)
  vec(end)
  if (
    min.some(
      (v, i) =>
        !Number.isInteger(v) || v < 0 || !Number.isInteger(end[i]) || end[i] <= v || end[i] > b.size[i],
    )
  )
    fail('voxelBounds', [], 'Expected a nonempty range of cell indices.')
  const totals = [0, 0, 0, 0]
  for (let z = min[2]; z < end[2]; z++)
    for (let y = min[1]; y < end[1]; y++)
      for (let x = min[0]; x < end[0]; x++) totals[b.states[x + b.size[0] * (y + b.size[1] * z)]]++
  return {
    empty: totals[0],
    occupied: totals[1],
    unknown: totals[2],
    unavailable: totals[3],
    state: totals[1] ? occupied : totals[3] ? unavailable : totals[2] ? unknown : empty,
  }
}

/** Clip against the original box and an optional opaque hit, then integrate
 * positive-length DDA intervals. A ray starting inside has no negative prefix. */
export function integrate(b: Block, input: Ray, maxM = Infinity) {
  if (!b.hasDensity) fail('voxelDensity', [], 'Occupancy alone has no optical depth.')
  if (!(maxM >= 0)) fail('voxelInterval', [], 'Invalid end of optical interval.')
  const { origin, direction: d } = ray(input)
  const o = origin.map((v, i) => v - b.origin[i])
  let start = 0,
    end = maxM
  let tau = 0,
    unmeasuredM = 0,
    missingM = 0,
    visited = 0
  for (let i = 0; i < 3; i++) {
    const hi = b.size[i] * b.cellM
    if (d[i] === 0) {
      if (o[i] < 0 || o[i] >= hi) end = 0
    } else {
      const near = -o[i] / d[i],
        far = (hi - o[i]) / d[i]
      start = Math.max(start, Math.min(near, far))
      end = Math.min(end, Math.max(near, far))
    }
  }
  if (start < end) {
    const cell = o.map((v, i) =>
      Math.max(0, Math.min(b.size[i] - 1, Math.floor((v + d[i] * start) / b.cellM))),
    )
    const next = d.map((v, i) => (v === 0 ? Infinity : ((cell[i] + Number(v > 0)) * b.cellM - o[i]) / v))
    while (start < end) {
      const t = Math.min(end, next[0], next[1], next[2])
      if (t > start) {
        const k = cell[0] + b.size[0] * (cell[1] + b.size[1] * cell[2])
        if (b.states[k] === unknown) unmeasuredM += t - start
        else if (b.states[k] === unavailable) missingM += t - start
        else tau += b.density[k] * (t - start)
        visited++
        start = t
      }
      if (t === end) break
      for (let i = 0; i < 3; i++)
        if (next[i] === t) {
          cell[i] += Math.sign(d[i])
          if (cell[i] < 0 || cell[i] >= b.size[i]) end = t
          next[i] += b.cellM / Math.abs(d[i])
        }
    }
  }
  const complete = unmeasuredM + missingM === 0
  return {
    transmission: complete ? Math.exp(-tau) : null,
    opticalDepth: complete ? tau : null,
    visited,
    unmeasuredM,
    missingM,
  }
}

export function encode(b: Block) {
  const { origin, size, cellM, hasDensity } = b
  const n = count(b)
  const body = new Uint8Array(n * (hasDensity ? 5 : 1))
  body.set(b.states)
  if (hasDensity) {
    const view = new DataView(body.buffer)
    for (let i = 0; i < n; i++) view.setFloat32(n + 4 * i, b.density[i], true)
  }
  return envelope('VOX1', { origin, size, cellM, hasDensity }, body)
}
export function decode(bytes: Uint8Array) {
  const { header, payload } = unpack<Grid & { hasDensity: boolean }>('VOX1', bytes)
  const n = count(header)
  if (typeof header.hasDensity !== 'boolean' || payload.length !== n * (header.hasDensity ? 5 : 1))
    fail('voxelPage', [], 'VOX1 grid and body length do not agree.')
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  const density = header.hasDensity ? new Float32Array(n) : undefined
  if (density) for (let i = 0; i < n; i++) density[i] = view.getFloat32(n + 4 * i, true)
  return block({ ...header, states: payload.subarray(0, n), density })
}
