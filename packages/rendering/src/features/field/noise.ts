import { module, wgsl } from '../../ir/build'
import { fail } from '../../ir/fault'

/** Lattice noise that is exact at any distance from the origin and equal on the CPU and the GPU.
 *
 * Shaders know a place as a whole cell of 1024 m and metres inside it. The number of lattice steps
 * per cell is therefore a fraction with a power of two below: `multiplier / 2^shift`. Then the
 * lattice point of a cell is found with integers, and nothing is rounded away from home. */
export type Lattice = Readonly<{
  /** Whole numbers (a, b, h) that turn the lattice about the vertical by atan(b / a). */
  turn: readonly [number, number, number]
  multiplier: number
  shift: number
  /** Lattice steps per metre along the turned axes, divided by h. */
  scale: number
}>
const turns = [
  [1, 0, 1],
  [4, 3, 5],
  [12, 5, 13],
  [8, 15, 17],
] as const
export const turnCount = turns.length

/** Finds the lattice whose points are `size` metres apart, to within 0.2 %. */
export function latticeOf(size: number, turn = 0): Lattice {
  if (!(size >= 1e-3 && size <= 1e6))
    fail(
      'field',
      ['size'],
      'The size of a pattern must lie between 0.001 and 1000000 m',
      { size: String(size) },
      'validation',
    )
  const [a, b, h] = turns[((turn % turns.length) + turns.length) % turns.length]
  const perCell = 1024 / (size * h)
  let shift = 8 - Math.floor(Math.log2(perCell))
  let multiplier = Math.round(perCell * 2 ** shift)
  if (multiplier === 512) [multiplier, shift] = [256, shift - 1]
  return { turn: [a, b, h], multiplier, shift, scale: (multiplier * 2 ** -shift) / 1024 }
}

/** Factors that give a root mean square of 1/3, so nearly all values lie in [-1, 1], and means of
 * cellular noise. The test "Noise keeps its statistics" measures them again. */
export const statistics = {
  gradient: { ground: 1.8956, volume: 1.7443 },
  value: { ground: 0.7386, volume: 0.8318 },
  distance: 0.4291,
  edge: 0.1349,
}

// ---------------------------------------------------------------- on the CPU

const unit = 1 / 16777216
const two = 2 / 16777216
let [h0, h1, h2] = [0, 0, 0]
/** pcg3d, Jarzynski and Olano 2020. The results are left in h0, h1 and h2, as whole numbers of 24
 * bits, because JavaScript would allocate memory for fractions. */
function hash(x: number, y: number, z: number): void {
  let a = (Math.imul(x, 1664525) + 1013904223) | 0
  let b = (Math.imul(y, 1664525) + 1013904223) | 0
  let c = (Math.imul(z, 1664525) + 1013904223) | 0
  a = (a + Math.imul(b, c)) | 0
  b = (b + Math.imul(c, a)) | 0
  c = (c + Math.imul(a, b)) | 0
  a ^= a >>> 16
  b ^= b >>> 16
  c ^= c >>> 16
  a = (a + Math.imul(b, c)) | 0
  b = (b + Math.imul(c, a)) | 0
  c = (c + Math.imul(a, b)) | 0
  h0 = a >>> 8
  h1 = b >>> 8
  h2 = c >>> 8
}
/** Three random numbers in [0, 1) that belong to a point of a lattice, equal to `spatial_random` of
 * the shader module `spatial.noise`. */
export function latticeRandom(
  x: number,
  y: number,
  z: number,
  seed: number,
): readonly [number, number, number] {
  hashSeeded(x, y, z, seed)
  return [h0 * unit, h1 * unit, h2 * unit]
}
const hashSeeded = (x: number, y: number, z: number, seed: number) =>
  hash(
    (x + Math.imul(seed, 0x9e3779b9)) | 0,
    (y + Math.imul(seed, 0x7f4a7c15)) | 0,
    (z + Math.imul(seed, 0x94d049bb)) | 0,
  )
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
/** How much of a pattern with this spacing samples of this width still show. */
const visible = (width: number, spacing: number) => {
  const t = Math.min(1, Math.max(0, (width / spacing - 0.3) / 0.6))
  return 1 - t * t * (3 - 2 * t)
}
/** Lattice coordinates of a world position. */
const toLattice = ({ turn: [a, b, h], scale }: Lattice, x: number, y: number, z: number) =>
  [(a * x + b * z) * scale, h * y * scale, (a * z - b * x) * scale] as const

export type NoiseValues = Readonly<{
  lattice: Lattice
  size: number
  seed: number
  basis: 'gradient' | 'value'
  volume: boolean
}>
/** Prepares one octave. Rasters ask for millions of values, so everything is worked out before. */
export function noiseFunction(
  o: NoiseValues,
): (x: number, y: number, z: number, width: number) => number {
  const { volume, size } = o
  const { scale } = o.lattice
  const [a, b, h] = o.lattice.turn.map((value) => value * scale)
  const value = o.basis === 'value'
  const strength = statistics[o.basis][volume ? 'volume' : 'ground']
  const [sx, sy, sz] = [0x9e3779b9, 0x7f4a7c15, 0x94d049bb].map((odd) => Math.imul(o.seed, odd))
  /** Four corners of one floor of the lattice. */
  const square = (i: number, j: number, k: number, f: number, g: number, e: number) => {
    const [s, r] = [fade(f), fade(e)]
    let sum = 0
    for (let n = 0; n < 4; n++) {
      const right = n & 1
      const down = n >> 1
      hash((i + right + sx) | 0, (j + sy) | 0, (k + down + sz) | 0)
      const own = value
        ? h0 * two - 1
        : (h0 * two - 1) * (f - right) + (h2 * two - 1) * (e - down) + (volume ? (h1 * two - 1) * g : 0)
      sum += (right ? s : 1 - s) * (down ? r : 1 - r) * own
    }
    return sum
  }
  return (x, y, z, width) => {
    const shown = visible(width, size)
    if (shown === 0) return 0
    const u = a * x + b * z
    const w = a * z - b * x
    const i = Math.floor(u)
    const k = Math.floor(w)
    if (!volume) return square(i, 0, k, u - i, 0, w - k) * strength * shown
    const v = h * y
    const j = Math.floor(v)
    const t = fade(v - j)
    const below = square(i, j, k, u - i, v - j, w - k)
    const above = square(i, j + 1, k, u - i, v - j - 1, w - k)
    return (below * (1 - t) + above * t) * strength * shown
  }
}
export type CellValues = Readonly<{ lattice: Lattice; size: number; seed: number; jitter: number }>
/** Distance to the nearest point, half its lead over the next, and two random numbers of it. */
export function cellsAt(o: CellValues, x: number, z: number, width: number): number[] {
  const shown = visible(width, o.size)
  const [u, , w] = toLattice(o.lattice, x, 0, z)
  const [i, k] = [Math.floor(u), Math.floor(w)]
  let [near, next, first, second] = [8, 8, 0.5, 0.5]
  for (let n = 0; n < 9; n++) {
    const [a, c] = [(n % 3) - 1, Math.floor(n / 3) - 1]
    hashSeeded(i + a, 0, k + c, o.seed)
    const d = Math.hypot(
      u - i - a - 0.5 - (h0 * unit - 0.5) * o.jitter,
      w - k - c - 0.5 - (h2 * unit - 0.5) * o.jitter,
    )
    if (d < near) {
      next = near
      near = d
      hashSeeded(i + a, 1, k + c, o.seed)
      first = h0 * unit
      second = h1 * unit
    } else if (d < next) next = d
  }
  const mix = (mean: number, value: number) => mean + (value - mean) * shown
  return [
    mix(statistics.distance, near),
    mix(statistics.edge, (next - near) / 2),
    mix(0.5, first),
    mix(0.5, second),
  ]
}

// ---------------------------------------------------------------- in shaders

export const pointModule = module('spatial.point', {
  description: 'A place that is exact however far the camera is from the origin.',
  code: wgsl`
    struct SpatialPoint {
      /** Whole cells of 1024 m. */
      cell: vec3i,
      /** The rest, m. It may reach beyond the cell. */
      place: vec3f,
      /** Details finer than this fade out, m. */
      width: f32,
    }
    /** Takes a position relative to the camera. */
    fn spatial_point(p: vec3f, width: f32) -> SpatialPoint {
      return SpatialPoint(view.cell, view.origin + p, width);
    }
    fn spatial_shift(p: SpatialPoint, by: vec3f) -> SpatialPoint {
      return SpatialPoint(p.cell, p.place + by, p.width);
    }
    /** The point above or below at a height in the world. */
    fn spatial_drape(p: SpatialPoint, height: f32) -> SpatialPoint {
      return SpatialPoint(p.cell, vec3f(p.place.x, height - f32(p.cell.y) * 1024.0, p.place.z), p.width);
    }
    /** Position relative to the camera, m. */
    fn spatial_relative(p: SpatialPoint) -> vec3f {
      return vec3f(p.cell - view.cell) * 1024.0 + (p.place - view.origin);
    }
    /** Coordinates in the world, m. They lose digits far away. */
    fn spatial_world(p: SpatialPoint) -> vec3f { return vec3f(p.cell) * 1024.0 + p.place; }
  `,
})
export const noiseModule = module('spatial.noise', {
  description: 'Lattice noise that the CPU can repeat.',
  uses: ['spatial.point'],
  code: wgsl`
    struct SpatialLattice { cell: vec3i, place: vec3f }
    /** Finds the lattice cell of a point. See latticeOf. */
    fn spatial_lattice(p: SpatialPoint, turn: vec3i, multiplier: i32, shift: i32, scale: f32) -> SpatialLattice {
      let c = p.cell;
      let whole = vec3i(turn.x * c.x + turn.y * c.z, turn.z * c.y, turn.x * c.z - turn.y * c.x) * multiplier;
      let t = vec3f(turn);
      let q = vec3f(t.x * p.place.x + t.y * p.place.z, t.z * p.place.y, t.x * p.place.z - t.y * p.place.x);
      var base = whole;
      var part = vec3f(0.0);
      if (shift >= 0) {
        base = whole >> vec3u(u32(shift));
        part = vec3f(whole & vec3i((1 << u32(shift)) - 1)) / f32(1 << u32(shift));
      } else { base = whole << vec3u(u32(-shift)); }
      let at = part + q * scale;
      let low = floor(at);
      return SpatialLattice(base + vec3i(low), at - low);
    }
    /** pcg3d, Jarzynski and Olano 2020. */
    fn spatial_random(cell: vec3i, seed: u32) -> vec3f {
      var v = (bitcast<vec3u>(cell) + seed * vec3u(0x9e3779b9u, 0x7f4a7c15u, 0x94d049bbu)) * 1664525u
        + 1013904223u;
      v.x += v.y * v.z;
      v.y += v.z * v.x;
      v.z += v.x * v.y;
      v = v ^ (v >> vec3u(16u));
      v.x += v.y * v.z;
      v.y += v.z * v.x;
      v.z += v.x * v.y;
      return vec3f(v >> vec3u(8u)) / 16777216.0;
    }
    fn spatial_fade(t: vec3f) -> vec3f { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
    /** How much of a pattern with this spacing samples of this width still show. */
    fn spatial_visible(width: f32, spacing: f32) -> f32 {
      return 1.0 - smoothstep(0.3, 0.9, width / spacing);
    }
    /** Perlin 2002, or value noise, over the ground. */
    fn spatial_noise_ground(l: SpatialLattice, seed: u32, value: bool) -> f32 {
      let s = spatial_fade(l.place);
      var sum = 0.0;
      for (var n = 0; n < 4; n++) {
        let c = vec3i(n & 1, 0, n >> 1);
        let on = vec3f(c);
        let w = mix(1.0 - s, s, on);
        let r = spatial_random(vec3i(l.cell.x, 0, l.cell.z) + c, seed) * 2.0 - 1.0;
        let away = l.place - on;
        sum += w.x * w.z * select(r.x * away.x + r.z * away.z, r.x, value);
      }
      return sum * select(${statistics.gradient.ground.toFixed(5)}, ${statistics.value.ground.toFixed(5)}, value);
    }
    fn spatial_noise_volume(l: SpatialLattice, seed: u32, value: bool) -> f32 {
      let s = spatial_fade(l.place);
      var sum = 0.0;
      for (var n = 0; n < 8; n++) {
        let c = vec3i(n & 1, n >> 2, (n >> 1) & 1);
        let on = vec3f(c);
        let w = mix(1.0 - s, s, on);
        let r = spatial_random(l.cell + c, seed) * 2.0 - 1.0;
        sum += w.x * w.y * w.z * select(dot(r, l.place - on), r.x, value);
      }
      return sum * select(${statistics.gradient.volume.toFixed(5)}, ${statistics.value.volume.toFixed(5)}, value);
    }
    /** The two nearest points of a jittered lattice (Worley 1996): distance to the nearest, half its
     * lead over the next, and two random numbers of it. */
    fn spatial_cells(l: SpatialLattice, seed: u32, jitter: f32, shown: f32) -> vec4f {
      var near = 8.0;
      var next = 8.0;
      var found = vec3i(0);
      for (var n = 0; n < 9; n++) {
        let c = vec3i(n % 3 - 1, 0, n / 3 - 1);
        let cell = vec3i(l.cell.x, 0, l.cell.z) + c;
        let away = l.place - vec3f(c) - 0.5 - (spatial_random(cell, seed) - 0.5) * jitter;
        let d = length(away.xz);
        if (d < near) {
          next = near;
          near = d;
          found = cell;
        } else if (d < next) { next = d; }
      }
      let r = spatial_random(found + vec3i(0, 1, 0), seed);
      return mix(vec4f(${statistics.distance.toFixed(5)}, ${statistics.edge.toFixed(5)}, 0.5, 0.5),
        vec4f(near, 0.5 * (next - near), r.xy), shown);
    }
  `,
})
