import { sampleImageGrid } from './image-grid'
import { fail } from '../../ir/fault'
import { steps, type Node, type Surface } from './node'
import {
  zero,
  dot,
  add,
  mul,
  sat,
  ease,
  mix,
  jet,
  fractal,
  cells,
  patternValue,
  waves,
  tiles,
  type Jet,
  type Vec,
  type Location,
  type Pattern,
} from './sample-noise'

type Matter = {
  color: Vec
  alpha: number
  roughness: number
  metallic: number
  occlusion: number
  emissive: Vec
  relief: number
  depth: number
  slope: Jet
  wetness: number
}
type Value = Jet | Location | Pattern | Vec | Matter
const chain = (a: Jet, v: number, d: number) => jet(v, mul(a.g, d), a.l * d * d)
const binary = (a: Jet, b: Jet, v: number, s: number, t: number) =>
  jet(v, add(mul(a.g, s), mul(b.g, t)), a.l * s * s + b.l * t * t)
const colors = (a: Vec, b: Vec, t: number) => a.map((v, i) => mix(v, b[i], t))
function over(a: Jet, b: Jet) {
  const normal = (s: Vec) => mul([-s[0], -s[1], 1], 1 / Math.hypot(s[0], s[1], 1))
  const n = normal(a.g),
    v = normal(b.g)
  const cross = (x: Vec, y: Vec) => [
    x[1] * y[2] - x[2] * y[1],
    x[2] * y[0] - x[0] * y[2],
    x[0] * y[1] - x[1] * y[0],
  ]
  const axis = [-n[1], n[0], 0],
    first = cross(axis, v)
  const r = add(add(v, first), mul(cross(axis, first), 1 / Math.max(1 + n[2], 0.001)))
  return jet(0, add([0, 0, 1], mul(r, -1 / Math.max(0.1, r[2]))), a.l + b.l)
}
function cover(a: Matter, b: Matter, s: Jet, [soft, follow, rise]: Vec, pixel: number): Matter {
  if (s.v <= 0) return a
  const range = Math.max(a.depth + b.depth, 1e-6)
  const hold = (a.relief * a.depth + (1 - b.relief) * b.depth) / range
  const change = add(mul(s.g, 1 + soft), mul(add(b.slope.g, mul(a.slope.g, -1)), 1 / range))
  const width = Math.max(soft, Math.hypot(...change) * pixel)
  const t = sat((s.v * (1 + width) - hold) / width),
    w = ease(t)
  if (w === 0) return a
  const laid = over(chain(a.slope, 0, follow), b.slope)
  const edge = mul(change, (6 * t * (1 - t) * rise) / width),
    shown = soft / width
  const slope = jet(
    0,
    add(colors(a.slope.g, laid.g, w), mul(edge, shown)),
    mix(a.slope.l, laid.l, w) + Math.min(dot(edge, edge), 1) * (1 - shown * shown),
  )
  const depth = mix(a.depth, a.depth * follow + b.depth, w)
  const height = mix(a.relief * a.depth, a.relief * a.depth * follow + b.relief * b.depth, w)
  return {
    color: colors(a.color, b.color, w),
    alpha: mix(a.alpha, b.alpha, w),
    roughness: mix(a.roughness ** 4, b.roughness ** 4, w) ** 0.25,
    metallic: mix(a.metallic, b.metallic, w),
    occlusion: mix(a.occlusion, b.occlusion, w),
    emissive: colors(a.emissive, b.emissive, w),
    relief: height / Math.max(depth, 1e-6),
    depth,
    slope,
    wetness: mix(a.wetness, b.wetness, w),
  }
}
/** Explicit 3D inputs. Without them the original XY coupon keeps its semantics. */
export type MaterialPoint = {
  position: Vec
  rest: Vec
  normal: Vec
  uv: readonly [number, number]
  uvPerM?: number
  edgeM: number
  slot: (id: string) => number
}
function evaluate(
  item: Node,
  args: Value[],
  p: Vec,
  pixel: number,
  inputs: Readonly<Record<string, number>>,
  extent: readonly [number, number],
  hit?: MaterialPoint,
): Value {
  const params = item.literals ?? []
  const [lo, hi] = params
  // Argument kinds were checked by the constructors. Keep the same linear register order as steps().
  const [a, b, c] = args as Jet[]
  const at = args[0] as Location,
    pattern = args[0] as Pattern,
    m = args[0] as Matter
  const rgb = args[0] as Vec,
    other = args[1] as Vec
  switch (item.op) {
    case 'slot':
    case 'facing':
    case 'restEdge': {
      if (!hit) fail('material.unsupported', ['field'], 'This field requires a surface point')
      if (item.op === 'slot') return jet(hit.slot(item.input!))
      if (item.op === 'restEdge') return jet(hit.edgeM)
      const length = Math.hypot(...params)
      if (params.length !== 3 || !Number.isFinite(length) || length === 0)
        fail('parameter', ['direction'], 'Expected a nonzero direction', {}, 'validation')
      return jet(dot(hit.normal, params) / length)
    }
    case 'imageMask':
      return sampleImageGrid(at, params)
    case 'uv': {
      if (hit) {
        const rate = hit.uvPerM ?? 1
        return {
          p: [...hit.uv, 0],
          width: pixel * rate,
          size: [1024, 1024, 1024],
          turn: [
            [rate, 0, 0],
            [0, rate, 0],
            [0, 0, 0],
          ],
        }
      }
      const x = 1 / extent[0],
        y = -1 / extent[1]
      return {
        p: [0.5 + p[0] * x, 0.5 + p[1] * y, 0],
        width: pixel * Math.max(x, -y),
        size: [1024, 1024, 1024],
        turn: [
          [x, 0, 0],
          [0, y, 0],
          [0, 0, 0],
        ],
      }
    }
    case 'world':
    case 'object':
      return {
        p: hit ? (item.op === 'world' ? hit.position : hit.rest) : p,
        width: pixel,
        size: [1024, 1024, 1024],
        turn: [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
      }
    case 'stretch':
    case 'warp': {
      const stretch = item.op === 'stretch',
        by = args.slice(1) as Jet[]
      const turn = at.turn.map((v, i) => (stretch ? mul(v, params[i]) : add(v, by[i].g)))
      return {
        turn,
        p: at.p.map((x, i) => (stretch ? x * params[i] : x + by[i].v)),
        size: stretch ? at.size.map((x, i) => x * params[i]) : at.size,
        width: pixel * Math.sqrt(Math.max(...turn.map((t) => dot(t, t)))),
      }
    }
    case 'coordinate':
      return jet(at.p[lo], at.turn[lo])
    case 'fractal':
      return fractal(at, params)
    case 'cells':
      return cells(at, params)
    case 'tiles':
      return tiles(at, params)
    case 'stripes':
    case 'waves':
      return waves(at, b, params, pixel, item.op === 'stripes')
    case 'edge':
      return pattern.edge!
    case 'distance':
      return pattern.distance!
    case 'facet':
    case 'random':
      return patternValue(pattern, lo, item.op === 'facet')
    case 'constant':
      return jet(lo)
    case 'input': {
      const v = inputs[item.input!]
      if (!Number.isFinite(v))
        fail('material.input', [item.input!], 'Supply a finite value for this input')
      return jet(v)
    }
    case 'field_add':
      return binary(a, b, a.v + b.v, 1, 1)
    case 'field_subtract':
      return binary(a, b, a.v - b.v, 1, -1)
    case 'field_multiply':
      return binary(a, b, a.v * b.v, b.v, a.v)
    case 'field_divide': {
      const d = (b.v >= 0 ? 1 : -1) * Math.max(1e-6, Math.abs(b.v))
      return binary(a, b, a.v / d, 1 / d, -a.v / (d * d))
    }
    case 'field_minimum':
      return a.v < b.v ? a : b
    case 'field_maximum':
      return a.v > b.v ? a : b
    case 'smoothMinimum': {
      const t = sat(0.5 + (0.5 * (b.v - a.v)) / lo)
      return binary(b, a, mix(b.v, a.v, t) - lo * t * (1 - t), 1 - t, t)
    }
    case 'mix': {
      const d = b.v - a.v,
        j = binary(a, b, a.v + d * c.v, 1 - c.v, c.v)
      return jet(j.v, add(j.g, mul(c.g, d)), j.l + c.l * d * d)
    }
    case 'piece': {
      if (b.v < lo) return a
      const t = b.v - lo,
        [, , u, v, w] = params
      return chain(b, hi + t * (u + t * (v + t * w)), u + t * (2 * v + t * 3 * w))
    }
    case 'clamp':
      return chain(a, Math.max(lo, Math.min(hi, a.v)), Number(a.v > lo && a.v < hi))
    case 'linear': {
      const t = sat((a.v - lo) / (hi - lo))
      return chain(a, t, t > 0 && t < 1 ? 1 / (hi - lo) : 0)
    }
    case 'smooth': {
      const d = Math.sign(hi - lo) / Math.max(Math.abs(hi - lo), Math.hypot(...a.g) * pixel + 1e-6)
      const t = sat((a.v - 0.5 * (lo + hi)) * d + 0.5)
      return chain(a, ease(t), 6 * t * (1 - t) * d)
    }
    case 'absolute':
      return chain(a, Math.abs(a.v), a.v >= 0 ? 1 : -1)
    case 'invert':
      return chain(a, 1 - a.v, -1)
    case 'sine':
      return chain(a, Math.sin(2 * Math.PI * a.v), 2 * Math.PI * Math.cos(2 * Math.PI * a.v))
    case 'power': {
      const base = Math.max(1e-6, a.v),
        v = base ** lo
      return chain(a, v, a.v > 0 ? (lo * v) / base : 0)
    }
    case 'distanceToZero':
    case 'line': {
      const size = Math.max(Math.hypot(...a.g), 1e-6),
        d = jet(Math.abs(a.v) / size, mul(a.g, (a.v >= 0 ? 1 : -1) / size))
      if (item.op !== 'line') return d
      const width = Math.max(0, b.v),
        shown = Math.max(width, pixel),
        soft = Math.max(lo, pixel),
        share = width / shown
      const t = sat((0.5 * (shown + soft) - d.v) / soft)
      return chain(d, share * ease(t), (-share * 6 * t * (1 - t)) / soft)
    }
    case 'luminance':
      return jet(dot(rgb, [0.2126, 0.7152, 0.0722]))
    case 'calibration':
      return rgb.map((x, i) => sat((c.v + lo * (x - b.v)) * params[i + 1]))
    case 'rgb':
      return params
    case 'ramp':
      return colors(rgb, other, sat((c.v - lo) / hi))
    case 'colorMix':
      return colors(rgb, other, sat(c.v))
    case 'scale':
      return mul(rgb, Math.max(0, b.v))
    case 'colorMultiply':
      return rgb.map((x, i) => x * other[i])
    case 'zero':
      return jet(0)
    case 'slope':
      return chain(a, 0, lo)
    case 'slopeScale':
      return chain(a, 0, b.v)
    case 'over':
      return over(a, b)
    case 'surface': {
      const relief = args[3] as Jet,
        slope = binary(relief, args[4] as Jet, 0, lo, 1)
      return {
        color: rgb,
        alpha: 1,
        roughness: sat(b.v),
        metallic: sat(c.v),
        occlusion: 1,
        emissive: zero,
        relief: sat(relief.v),
        depth: lo,
        slope,
        wetness: 0,
      }
    }
    case 'displace': {
      const [gain, amplitude, datum] = params
      const original = m.depth * gain
      const depth = original + 2 * (amplitude + Math.abs(datum))
      const h = original * (m.relief - 0.5) + amplitude * (2 * b.v - 1) + datum
      const slope = jet(
        0,
        add(mul(m.slope.g, gain), mul(b.g, 2 * amplitude)),
        m.slope.l * gain * gain + 4 * b.l * amplitude * amplitude,
      )
      return { ...m, depth, relief: sat(0.5 + h / Math.max(1e-20, depth)), slope }
    }
    case 'cover':
      return cover(m, args[1] as Matter, c, params, pixel)
    case 'wet': {
      // The canonical XY coupon is vertical. Standing water is zero for this normal.
      const soaked = sat(b.v * 2),
        hold = 0.47 * c.v * soaked
      return {
        ...m,
        color: m.color.map((x) => mix((x * (1 - hold)) / (1 - hold * x), x, m.metallic)),
        roughness: mix(m.roughness, Math.min(m.roughness, 0.35), soaked * mix(0.5, 1, c.v)),
        wetness: sat(Math.max(m.wetness, soaked * 0.5)),
      }
    }
    case 'paint':
      return { ...m, color: other }
    case 'emit':
      return { ...m, emissive: other }
    case 'polish':
      return { ...m, roughness: sat(b.v) }
    case 'occlude':
      return { ...m, occlusion: sat(b.v) }
    case 'metal':
      return { ...m, metallic: sat(b.v) }
    case 'cut':
      return { ...m, alpha: b.v }
    case 'scaleSlope':
      return { ...m, slope: chain(m.slope, 0, b.v) }
    case 'detail':
      if (!b.l && !b.g[0] && !b.g[1] && !b.g[2]) return m
      return { ...m, slope: over(m.slope, b) }
    case 'color':
      return m.color
    case 'normalCosine': {
      const n = hit?.normal ?? [0, 0, 1]
      const tangent = add(m.slope.g, mul(n, -dot(n, m.slope.g)))
      return jet(1 / Math.hypot(1, ...tangent))
    }
    case 'roughness':
    case 'occlusion':
    case 'metallic':
    case 'wetness':
      return jet(m[item.op])
    case 'relief':
      return chain(m.slope, m.relief, 1 / Math.max(m.depth, 1e-6))
    default:
      return fail(
        'material.unsupported',
        [item.op ?? item.gives],
        'No CPU implementation for this device operation',
      )
  }
}
// A preview run may substitute equivalent registers, read a previously computed plane
// or record samples. The ordinary sampler does not allocate traces or consult a clock.
export type SampleInstruction = {
  skip?: boolean
  alias?: number
  load?: Value[]
  store?: Value[]
  measure?: { ms: number; bytes: number }
}
function numericBytes(value: unknown): number {
  if (typeof value === 'number') return 8
  if (!value || typeof value !== 'object') return 0
  return Object.values(value).reduce<number>((sum, v) => sum + numericBytes(v), 0)
}
/** Compile shared nodes once. A sampler owns its registers and cannot leak them into another session. */
export function materialSampler(
  surface: Surface,
  inputs: Readonly<Record<string, number>> = {},
  extent: readonly [number, number] = [1, 1],
  instructions?: readonly SampleInstruction[],
) {
  const nodes = steps(surface)
  const ids = new Map(nodes.map((n, i) => [n, i]))
  const operands = nodes.map((n) => n.args.map((a) => ids.get(a)!))
  const values: Value[] = []
  const args: Value[] = []
  let sample = -1
  return (x: number, y: number, pixel: number, hit?: MaterialPoint) => {
    sample++
    const p = [x, y, 0]
    for (let i = 0; i < nodes.length; i++) {
      const op = instructions?.[i]
      if (op?.skip) continue
      if (op?.alias !== undefined) {
        values[i] = values[op.alias]
        continue
      }
      if (op?.load) {
        values[i] = op.load[sample]
        continue
      }
      const indices = operands[i]
      args.length = indices.length
      for (let j = 0; j < indices.length; j++) args[j] = values[indices[j]]
      const start = op?.measure ? performance.now() : 0
      const value = (values[i] = evaluate(nodes[i], args, p, pixel, inputs, extent, hit))
      if (op?.measure) {
        op.measure.ms += performance.now() - start
        if (!sample) op.measure.bytes = numericBytes(value)
      }
      if (op?.store) op.store.push(value)
    }
    return values[values.length - 1] as Matter
  }
}
