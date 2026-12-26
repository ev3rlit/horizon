import { f32, input as hostInput, module, uniform, wgsl } from '../../ir/build'
import type { Id, ValueType } from '../../ir/types'
import { hashText } from '../../shader/hash'
import { registerOperator, type FieldValue, type Printing } from './node'
import { cellsAt, noiseFunction, type CellValues, type NoiseValues } from './noise'
import { rasterGradient, sampleRaster, type RasterFilter } from './raster'

/** Prints a number as an f32 literal. */
export const literal = (value: number): string => {
  const text = String(Math.fround(value) === 0 ? 0 : Number(value.toPrecision(9)))
  return /[.e]/.test(text) ? text : `${text}.0`
}
export const vectorText = (values: readonly number[]): string =>
  values.length === 1 ? literal(values[0]) : `vec${values.length}f(${values.map(literal).join(', ')})`
export const typeOf = (width: number): 'f32' | 'vec2f' | 'vec3f' | 'vec4f' =>
  width === 1 ? 'f32' : (`vec${width}f` as 'vec2f')
export const identifier = (id: Id): string => id.replace(/\W/g, '_')

/** A module that only holds functions of numbers. */
export const mathModule = module('spatial.math', {
  description: 'Curves that field operators share.',
  code: wgsl`
    fn spatial_smooth_minimum(a: vec4f, b: vec4f, width: vec4f) -> vec4f {
      let h = max(width - abs(a - b), vec4f(0.0)) / width;
      return min(a, b) - h * h * width * 0.25;
    }
    /** Adds one cubic piece of a curve to what the pieces before it gave. */
    fn spatial_piece(before: f32, x: f32, start: f32, c: vec4f) -> f32 {
      let t = x - start;
      return select(before, c.x + t * (c.y + t * (c.z + t * c.w)), t >= 0.0);
    }
  `,
})

const part = (value: FieldValue, i: number): number =>
  typeof value === 'number' ? value : value.length === 1 ? value[0] : value[i]
const list = (value: FieldValue): readonly number[] => (typeof value === 'number' ? [value] : value)
/** Prints an argument with as many components as the result has. */
const wide = ({ args, widths, width }: Printing, i: number): string =>
  widths[i] === width || width === 1 ? args[i] : `${typeOf(width)}(${args[i]})`

/** An operator that works on every component alone. */
const componentwise = (
  id: string,
  code: string,
  calculate: (...values: number[]) => number,
  uses: readonly Id[] = [],
) =>
  registerOperator({
    id,
    uses,
    print: (step) => code.replace(/\$(\d)/g, (_, i: string) => wide(step, Number(i))),
    run: ({ width }) =>
      width === 1
        ? (args) => calculate(...(args as number[]))
        : (args) =>
            Array.from({ length: width }, (_, i) => calculate(...args.map((value) => part(value, i)))),
  })
const saturate = (value: number) => Math.min(1, Math.max(0, value))

registerOperator({
  id: 'constant',
  print: ({ values }) => vectorText(values as number[]),
  run: ({ values, width }) => {
    const value = width === 1 ? (values as number[])[0] : (values as number[])
    return () => value
  },
})
const inputName = (id: Id) => `field_${identifier(id)}_${hashText(id).slice(0, 6)}`
registerOperator({
  id: 'input',
  print: ({ values }) => `u.${inputName((values as { id: Id }).id)}`,
  run: ({ values, environment }) => {
    const { id } = values as { id: Id }
    // Pin the input before the sampler publishes its version, as for raster and slot reads.
    const value = environment.input(id)
    return () => value
  },
  uniforms: (values) => {
    const { id, width } = values as { id: Id; width: number }
    return {
      [inputName(id)]:
        width === 1 ? f32(hostInput(id)) : uniform(typeOf(width) as ValueType, hostInput(id)),
    }
  },
})
registerOperator({
  id: 'coordinate',
  uses: ['spatial.point'],
  print: ({ at, values }) => `spatial_world(${at}).${values as string}`,
  run:
    ({ values }) =>
    (_, at) =>
      at[values as 'x' | 'y' | 'z'],
})

// ---------------------------------------------------------------- patterns

const latticeText = (at: string, { lattice }: Pick<NoiseValues, 'lattice'>) =>
  `spatial_lattice(${at}, vec3i(${lattice.turn.join(', ')}), ${lattice.multiplier}, ${lattice.shift}, ${literal(lattice.scale)})`
registerOperator({
  id: 'noise',
  uses: ['spatial.noise'],
  print: ({ at, values, helper }) => {
    const o = values as unknown as NoiseValues
    const call = `spatial_noise_${o.volume ? 'volume' : 'ground'}(${latticeText('p', o)}, ${o.seed}u, ${String(o.basis === 'value')})`
    // Hidden octaves cost nothing.
    return `${helper(wgsl`
      fn $name(p: SpatialPoint) -> f32 {
        let shown = spatial_visible(p.width, ${literal(o.size)});
        if (shown <= 0.0) { return 0.0; }
        return ${call} * shown;
      }
    `)}(${at})`
  },
  run: ({ values }) => {
    const noise = noiseFunction(values as unknown as NoiseValues)
    return (_, at) => noise(at.x, at.y, at.z, at.width)
  },
})
registerOperator({
  id: 'cells',
  uses: ['spatial.noise'],
  print: ({ at, values }) => {
    const o = values as unknown as CellValues
    return `spatial_cells(${latticeText(at, o)}, ${o.seed}u, ${literal(o.jitter)}, spatial_visible(${at}.width, ${literal(o.size)}))`
  },
  run: ({ values }) => {
    const o = values as unknown as CellValues
    return (_, at) => cellsAt(o, at.x, at.z, at.width)
  },
})
registerOperator({
  id: 'offset',
  uses: ['spatial.point'],
  print: ({ at, values }) => {
    const place = values as number[]
    const cells = place.map((value) => Math.floor(value / 1024))
    const rest = place.map((value, i) => value - cells[i] * 1024)
    return `(vec2f(${at}.cell.xz - vec2i(${cells.join(', ')})) * 1024.0 + (${at}.place.xz - ${vectorText(rest)}))`
  },
  run: ({ values }) => {
    const [x, z] = values as number[]
    return (_, at) => [at.x - x, at.z - z]
  },
})
type Points = readonly (readonly [x: number, z: number])[]
registerOperator({
  id: 'path',
  uses: ['spatial.point'],
  print: ({ at, values, helper }) => {
    const points = values as unknown as Points
    const rows = points.map((point) => {
      const cells = point.map((value) => Math.floor(value / 1024))
      return vectorText([...cells, ...point.map((value, i) => value - cells[i] * 1024)])
    })
    return `${helper(wgsl`
      fn $name(p: SpatialPoint) -> vec2f {
        var points = array<vec4f, ${points.length}>(${rows.join(', ')});
        var best = vec2f(1e9, 0.0);
        var along = 0.0;
        for (var i = 0; i < ${points.length - 1}; i++) {
          let a = (points[i].xy - vec2f(p.cell.xz)) * 1024.0 + points[i].zw - p.place.xz;
          let b = (points[i + 1].xy - vec2f(p.cell.xz)) * 1024.0 + points[i + 1].zw - p.place.xz;
          let way = b - a;
          let size = length(way);
          let t = clamp(-dot(a, way) / (size * size), 0.0, 1.0);
          let near = a + way * t;
          let d = length(near);
          if (d < abs(best.x)) {
            best = vec2f(select(-d, d, way.x * a.y - way.y * a.x >= 0.0), along + t * size);
          }
          along += size;
        }
        return best;
      }
    `)}(${at})`
  },
  run: ({ values }) => {
    const points = values as unknown as Points
    return (_, at) => {
      let [distance, place, along] = [1e9, 0, 0]
      for (let i = 0; i + 1 < points.length; i++) {
        const [ax, ay] = [points[i][0] - at.x, points[i][1] - at.z]
        const [wx, wy] = [points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]]
        const size = Math.hypot(wx, wy)
        const t = saturate(-(ax * wx + ay * wy) / (size * size))
        const d = Math.hypot(ax + wx * t, ay + wy * t)
        if (d < Math.abs(distance)) {
          distance = wx * ay - wy * ax >= 0 ? d : -d
          place = along + t * size
        }
        along += size
      }
      return [distance, place]
    }
  },
})

// ---------------------------------------------------------------- data

type RasterValues = Readonly<{ id: Id; channel: number; count: number; filter: RasterFilter }>
const xyzw = 'xyzw'
export const rasterModuleId = (id: Id): Id => `field.raster.${id}`
registerOperator({
  id: 'raster',
  uses: (values) => ['spatial.point', rasterModuleId((values as unknown as RasterValues).id)],
  print: ({ at, values }) => {
    const { id, channel, count, filter } = values as unknown as RasterValues
    return `raster_${identifier(id)}_${filter}(${at}).${xyzw.slice(channel, channel + count)}`
  },
  run: ({ values, environment }) => {
    const { id, channel, count, filter } = values as unknown as RasterValues
    const raster = environment.raster(id)
    return count === 1
      ? (_, at) => sampleRaster(raster, at.x, at.z, { channel, filter })
      : (_, at) =>
          Array.from({ length: count }, (_, i) =>
            sampleRaster(raster, at.x, at.z, { channel: channel + i, filter }),
          )
  },
})
registerOperator({
  id: 'rasterGradient',
  uses: (values) => ['spatial.point', rasterModuleId((values as unknown as RasterValues).id)],
  print: ({ at, values }) => {
    const { id, channel } = values as unknown as RasterValues
    return `raster_${identifier(id)}_gradient(${at}, ${channel})`
  },
  run: ({ values, environment }) => {
    const { id, channel } = values as unknown as RasterValues
    const raster = environment.raster(id)
    return (_, at) => rasterGradient(raster, at.x, at.z, channel)
  },
})
type SlotValues = Readonly<{ id: Id; space: 'world' | 'world-xz'; relative: boolean }>
registerOperator({
  id: 'slot',
  uses: (values) => ['spatial.point', (values as unknown as SlotValues).id],
  print: ({ at, values }) => {
    const { id, space, relative } = values as unknown as SlotValues
    const place = `spatial_relative(${at})${space === 'world' ? '' : '.xz'}`
    const call = `${identifier(id)}(${place})`
    return relative ? `(${call} + f32(view.cell.y) * 1024.0 + view.origin.y)` : call
  },
  run: ({ values, environment }) => {
    const read = environment.slot((values as unknown as SlotValues).id)
    return (_, at) => read(at)
  },
})

// ---------------------------------------------------------------- arithmetic

componentwise('add', '($0 + $1)', (a, b) => a + b)
componentwise('subtract', '($0 - $1)', (a, b) => a - b)
componentwise('multiply', '($0 * $1)', (a, b) => a * b)
componentwise('divide', '($0 / $1)', (a, b) => a / b)
componentwise('minimum', 'min($0, $1)', Math.min)
componentwise('maximum', 'max($0, $1)', Math.max)
componentwise('absolute', 'abs($0)', Math.abs)
componentwise('floor', 'floor($0)', Math.floor)
componentwise('fract', 'fract($0)', (x) => x - Math.floor(x))
componentwise('exponential', 'exp($0)', Math.exp)
componentwise('logarithm', 'log($0)', Math.log)
componentwise('sine', 'sin($0 * 6.2831853)', (x) => Math.sin(x * 2 * Math.PI))
// WGSL leaves the power of a negative number open.
componentwise('power', 'pow(max($0, $1 * 0.0), $1)', (x, y) => Math.max(x, 0) ** y)
componentwise('clamp', 'clamp($0, $1, $2)', (x, low, high) => Math.min(Math.max(x, low), high))
componentwise('mix', 'mix($0, $1, $2)', (a, b, t) => a * (1 - t) + b * t)
componentwise('smooth', 'smoothstep($1, $2, $0)', (x, from, to) => {
  const t = saturate((x - from) / (to - from))
  return t * t * (3 - 2 * t)
})
componentwise('step', 'step($1, $0)', (x, edge) => (x >= edge ? 1 : 0))
registerOperator({
  id: 'smoothMinimum',
  uses: ['spatial.math'],
  print: (step) => {
    const as4 = (i: number) => (step.width === 4 ? wide(step, i) : pad(wide(step, i), step.width))
    const call = `spatial_smooth_minimum(${as4(0)}, ${as4(1)}, vec4f(${step.args[2]}))`
    return step.width === 4 ? call : `${call}.${xyzw.slice(0, step.width)}`
  },
  run:
    ({ width }) =>
    ([a, b, k]) => {
      const one = (i: number) => {
        const [x, y] = [part(a, i), part(b, i)]
        const h = Math.max((k as number) - Math.abs(x - y), 0) / (k as number)
        return Math.min(x, y) - (h * h * (k as number)) / 4
      }
      return width === 1 ? one(0) : Array.from({ length: width }, (_, i) => one(i))
    },
})
const pad = (text: string, width: number) =>
  width === 1 ? `vec4f(${text})` : `vec4f(${text}${', 0.0'.repeat(4 - width)})`
registerOperator({
  id: 'piece',
  uses: ['spatial.math'],
  print: ({ args, values }) => {
    const { from, c } = values as { from: number; c: number[] }
    return `spatial_piece(${args[0]}, ${args[1]}, ${literal(from)}, ${vectorText(c)})`
  },
  run: ({ values }) => {
    const { from, c } = values as { from: number; c: number[] }
    return ([before, x]) => {
      const t = (x as number) - from
      return t >= 0 ? c[0] + t * (c[1] + t * (c[2] + t * c[3])) : before
    }
  },
})

// ---------------------------------------------------------------- vectors

registerOperator({
  id: 'join',
  print: ({ args, width }) => `${typeOf(width)}(${args.join(', ')})`,
  run: () => (args) => args.flatMap(list),
})
registerOperator({
  id: 'components',
  print: ({ args, values }) => `${args[0]}.${values as string}`,
  run: ({ values, width }) => {
    const indices = [...(values as string)].map((name) => xyzw.indexOf(name))
    return width === 1
      ? ([value]) => part(value, indices[0])
      : ([value]) => indices.map((i) => part(value, i))
  },
})
registerOperator({
  id: 'length',
  print: ({ args }) => `length(${args[0]})`,
  run:
    () =>
    ([value]) =>
      Math.hypot(...list(value)),
})
registerOperator({
  id: 'normalize',
  print: ({ args }) => `(${args[0]} / max(length(${args[0]}), 1e-9))`,
  run:
    () =>
    ([value]) => {
      const size = Math.max(Math.hypot(...list(value)), 1e-9)
      return list(value).map((item) => item / size)
    },
})
registerOperator({
  id: 'dot',
  print: ({ args }) => `dot(${args[0]}, ${args[1]})`,
  run:
    () =>
    ([a, b]) =>
      list(a).reduce((sum, value, i) => sum + value * part(b, i), 0),
})
