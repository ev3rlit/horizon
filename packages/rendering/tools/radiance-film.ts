/** Independent CPU references for the fixed planar transport diagnostic.
 * Top-down linear pixels [direct, indirect, specular, total] in W/(m² sr).
 * Reads no GPU code, decisions, samples, transfer weights or display pixels. */
import { renderFilm, type Integrator, type Vec3 } from '@everlight/rendering/offline'
import { binaryKey } from '../src/offline/identity'
import { scatterKey, sequenceBase, uniform } from '../src/offline/transport/camera'

export type FilmInput = Readonly<{
  levels: readonly number[]
  bounce: readonly number[]
  shift: number
  shutter: number
  gi: boolean
}>
type Selection = readonly number[]
type Buffer = Float32Array | Float64Array

function dimensions(width: number, height: number, ids?: Selection) {
  if (
    ![width, height].every((v) => Number.isInteger(v) && v > 0 && v <= 16384) ||
    width * height > 2 ** 25
  )
    throw RangeError('Invalid film dimensions')
  if (
    ids &&
    (!ids.length ||
      ids.length > width * height ||
      new Set(ids).size !== ids.length ||
      !ids.every((v) => Number.isInteger(v) && v >= 0 && v < width * height))
  )
    throw RangeError('Invalid pixel selection')
  return ids?.length ?? width * height
}

function snapshot(input: FilmInput) {
  const levels = [...input.levels],
    bounce = [...input.bounce]
  if (
    ![levels, bounce].every((v) => v.length === 32 && v.every((x) => Number.isFinite(x) && x >= 0)) ||
    ![input.shift, input.shutter].every(Number.isFinite) ||
    typeof input.gi !== 'boolean'
  )
    throw RangeError('Invalid diagnostic scene')
  return { levels, bounce, shift: input.shift, shutter: input.shutter, gi: input.gi }
}

function receiver(id: number, width: number, height: number, shift: number) {
  return {
    x: 6.4 * (((id % width) + 0.5) / width - 0.5) + shift,
    y: 3.6 * (0.5 - (Math.floor(id / width) + 0.5) / height),
  }
}
function mirror(input: FilmInput, px: number, py: number) {
  const x = 2 * px - input.shift,
    y = 2 * py
  if (x < -4 || x >= 4 || y < -2 || y >= 2 || Math.abs((x + px) * 0.5 - input.shutter) < 0.28) return 0
  return 0.25 * input.levels[8 * (Math.floor(y) + 2) + Math.floor(x) + 4]
}

// div((x,y)/(2*(x²+y²+64))) = 64/(x²+y²+64)².
// Integrate this boundary flux around the rectangle, without panel centroid samples.
function corner(x: number, y: number) {
  const u = Math.sqrt(64 + x * x),
    v = Math.sqrt(64 + y * y)
  return 0.5 * ((x / u) * Math.atan(y / u) + (y / v) * Math.atan(x / v))
}
function rectangle(left: number, right: number, low: number) {
  return corner(right, low + 1) - corner(right, low) - corner(left, low + 1) + corner(left, low)
}

/** Closed form over every panel minus its occluded strip. Each panel consists of
 * 4096 equal cells with a single value, so interior cell boundaries cancel. */
export function analytic(input: FilmInput, width: number, height: number, ids?: Selection) {
  const n = dimensions(width, height, ids),
    scene = snapshot(input),
    out = new Float64Array(4 * n)
  for (let i = 0; i < n; i++) {
    const { x, y } = receiver(ids?.[i] ?? i, width, height, scene.shift)
    const shade = 2 * (scene.shutter - x)
    let d = 0,
      b = 0,
      total = 0
    for (let k = 0; k < 32; k++) {
      const left = (k % 8) - 4 - x,
        low = Math.floor(k / 8) - 2 - y
      const lo = Math.max(left, shade - 0.56),
        hi = Math.min(left + 1, shade + 0.56)
      const blocked = hi > lo ? rectangle(lo, hi, low) : 0
      const factor = (rectangle(left, left + 1, low) - blocked) * (0.5 / Math.PI)
      const l = scene.levels[k],
        bounce = scene.gi ? scene.bounce[k] : 0
      d += factor * l
      b += factor * bounce
      total += factor * (l + bounce)
    }
    const s = mirror(scene, x, y)
    out.set([d, b, s, total + s], 4 * i)
    if (!Number.isFinite(out[4 * i + 3])) throw RangeError('Invalid integral')
  }
  return out
}

const black: Vec3 = [0, 0, 0]
const gray = (x: number): Vec3 => [x, x, x]
/** Offline CPU film. Each stratum has two antithetic samples. Each panel
 * receives spp/32 samples, including zero weight slots for complete occlusion.
 * Pixel IDs refer to native pixel centres, independent of the selected subset. */
export async function reference(
  input: FilmInput,
  width: number,
  height: number,
  seed: number,
  spp: number,
  ids?: Selection,
) {
  const n = dimensions(width, height, ids),
    scene = snapshot(input),
    selection = ids?.slice()
  const side = Math.sqrt(spp / 64)
  if (
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed > 0xffffffff ||
    !Number.isInteger(side) ||
    side < 2 ||
    spp > 0xffffffff
  )
    throw RangeError('Expected uint32 seed and 64 * n² spp, n >= 2')
  const w = selection ? Math.min(n, width) : width,
    h = Math.ceil(n / w)
  const random = sequenceBase({ seed, time: 0 })
  const point = (i: number) => receiver(selection?.[i] ?? i, width, height, scene.shift)
  const integrator: Integrator = {
    center: () => ({ depth: 8, instance: 0, normal: [0, 0, 1] }),
    sample(i, j, index) {
      const at = j * w + i
      if (at >= n) return { emission: black, direct: black, indirect: black }
      const { x, y } = point(at)
      const k = Math.floor(index / (2 * side * side)),
        cell = Math.floor(index / 2) % (side * side)
      const token = scatterKey(random, selection?.[at] ?? at, index >>> 1)
      const u = uniform(token, 0),
        v = uniform(token, 1)
      const a = ((cell % side) + (index % 2 ? 1 - u : u)) / side
      const b = (Math.floor(cell / side) + (index % 2 ? 1 - v : v)) / side
      // The shadow width on the emitter (1.12 m) exceeds a panel width,
      // leaving at most one visible interval. Sample it with its own area.
      const left = (k % 8) - 4,
        right = left + 1,
        centre = 2 * scene.shutter - x
      const lo = centre < left + 0.5 ? Math.max(left, centre + 0.56) : left
      const hi = centre < left + 0.5 ? right : Math.min(right, centre - 0.56)
      const area = Math.max(0, hi - lo)
      const dx = lo + area * a - x,
        dy = Math.floor(k / 8) - 2 + b - y
      const r2 = 64 + dx * dx + dy * dy,
        weight = ((0.5 / Math.PI) * 32 * area * 64) / (r2 * r2)
      return {
        emission: black,
        direct: gray(weight * scene.levels[k]),
        indirect: scene.gi ? gray(weight * scene.bounce[k]) : black,
      }
    },
  }
  const film = await renderFilm(integrator, {
    key: binaryKey('radiance-plane@1', { scene, width, height, seed, spp, selection }),
    width: w,
    height: h,
    spp,
  })
  if (film.maxPassError > 1e-9) throw Error('Offline path decomposition failed')
  const out = new Float64Array(n * 4)
  for (let i = 0; i < n; i++) {
    const { x, y } = point(i),
      s = mirror(scene, x, y)
    out.set([film.direct[3 * i], film.indirect[3 * i], s, film.radiance[3 * i] + s], 4 * i)
  }
  return out
}

/** Supply either a native frame or packed selected pixels, in selection order.
 * A zero-energy reference has no relative error or brightness centroid. */
export function compare(
  expected: Float64Array,
  actual: Buffer,
  width: number,
  height: number,
  ids?: Selection,
) {
  const n = dimensions(width, height, ids)
  if (expected.length !== 4 * n || (actual.length !== 4 * n && actual.length !== 4 * width * height))
    throw RangeError('Film size mismatch')
  const native = actual.length !== expected.length
  let maxPassError = 0
  function channel(c: number) {
    const errors = new Float64Array(n)
    let a = 0,
      b = 0,
      ax = 0,
      ay = 0,
      bx = 0,
      by = 0,
      delta = 0,
      overTolerance = 0
    for (let i = 0; i < n; i++) {
      const id = ids?.[i] ?? i,
        p = 4 * (native ? id : i),
        r = expected[4 * i + c],
        v = actual[p + c]
      if (!Number.isFinite(r) || !Number.isFinite(v) || r < 0 || v < 0)
        throw RangeError('Invalid radiance')
      if (c === 3)
        maxPassError = Math.max(maxPassError, Math.abs(v - actual[p] - actual[p + 1] - actual[p + 2]))
      const x = (id % width) + 0.5,
        y = Math.floor(id / width) + 0.5
      a += r
      b += v
      ax += x * r
      ay += y * r
      bx += x * v
      by += y * v
      const error = (errors[i] = Math.abs(v - r))
      delta += error
      if (error > Math.max(0.001, 0.002 * r)) overTolerance++
    }
    errors.sort()
    return {
      relativeL1: a > 0 ? delta / a : null,
      relativeEnergy: a > 0 ? Math.abs(a - b) / a : null,
      p95: errors[Math.ceil(0.95 * n) - 1],
      max: errors[n - 1],
      overTolerance,
      centroidPixels: a > 0 && b > 0 ? Math.hypot(ax / a - bx / b, ay / a - by / b) : null,
    }
  }
  return {
    pixels: n,
    direct: channel(0),
    indirect: channel(1),
    specular: channel(2),
    total: channel(3),
    maxPassError,
  }
}

/** Fixed receiver masks from scene geometry alone. The edge mask includes
 * either side of the projected shutter boundary, one native pixel per side. */
export function regions(
  input: FilmInput,
  expected: Float64Array,
  actual: Buffer,
  width: number,
  height: number,
  ids?: Selection,
) {
  const n = dimensions(width, height, ids),
    scene = snapshot(input)
  if (expected.length !== 4 * n || (actual.length !== 4 * n && actual.length !== 4 * width * height))
    throw RangeError('Film size mismatch')
  const wall: number[] = [],
    reflection: number[] = [],
    shadow: number[] = [],
    edge: number[] = []
  for (let i = 0; i < n; i++) {
    const { x, y } = receiver(ids?.[i] ?? i, width, height, scene.shift)
    const qx = 2 * x - scene.shift,
      qy = 2 * y
    if (qx < -4 || qx >= 4 || qy < -2 || qy >= 2) {
      wall.push(i)
      continue
    }
    const distance = Math.abs((x + qx) / 2 - scene.shutter) - 0.28
    if (Math.abs(distance) <= (1.5 * 6.4) / width) edge.push(i)
    if (distance < 0) shadow.push(i)
    else reflection.push(i)
  }
  function inspect(indices: number[]) {
    if (!indices.length) return null
    const packed = new Float64Array(4 * indices.length)
    const read = new Float64Array(4 * indices.length)
    const native = indices.map((i) => ids?.[i] ?? i)
    for (const [at, i] of indices.entries()) {
      const src = actual.length === expected.length ? i : native[at]
      packed.set(expected.subarray(4 * i, 4 * i + 4), 4 * at)
      read.set(actual.subarray(4 * src, 4 * src + 4), 4 * at)
    }
    return compare(packed, read, width, height, native)
  }
  return {
    wall: inspect(wall),
    reflection: inspect(reflection),
    shadow: inspect(shadow),
    edge: inspect(edge),
  }
}
