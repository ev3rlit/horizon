import { fail } from '../../ir/fault'
import type { Id } from '../../ir/types'
import {
  fieldNode,
  toField,
  type Data,
  type FieldLike,
  type FieldSpace,
  type FieldWidth,
  type SpatialField,
} from './node'
import { latticeOf } from './noise'
import type { RasterFilter } from './raster'

type Scalar = SpatialField<1>

/** Checks a number that becomes part of a field. */
function within(value: number, name: string, low: number, high: number): number {
  if (!(value >= low && value <= high))
    fail(
      'field',
      [name],
      `${name} must lie between ${low} and ${high}`,
      { value: String(value), minimum: low, maximum: high },
      'validation',
    )
  return value
}
function whole(value: number, name: string, low: number, high: number): number {
  if (!Number.isInteger(within(value, name, low, high)))
    fail('field', [name], `${name} must be a whole number`, { value }, 'validation')
  return value
}

/** Joins the widths of arguments that are combined component by component. */
function widthOf(args: readonly SpatialField[], op: string): FieldWidth {
  const width = Math.max(...args.map((item) => item.width)) as FieldWidth
  if (args.some((item) => item.width !== width && item.width !== 1))
    fail(
      'field',
      [op],
      `${op} combines fields of equal width, or a field with single numbers`,
      { widths: args.map((item) => item.width) },
      'validation',
    )
  return width
}
type Combined<A extends readonly FieldLike[]> = A extends readonly (Scalar | number)[]
  ? Scalar
  : SpatialField
const combine = <const A extends readonly FieldLike[]>(op: string, ...args: A): Combined<A> => {
  const fields = args.map(toField)
  return fieldNode(op, widthOf(fields, op), fields) as unknown as Combined<A>
}
const fold =
  (op: string) =>
  <const A extends readonly [FieldLike, ...FieldLike[]]>(...args: A): Combined<A> =>
    args
      .slice(1)
      .reduce((sum: FieldLike, item) => combine(op, sum, item), toField(args[0])) as Combined<A>
const single = (op: string, ...args: readonly FieldLike[]): Scalar => {
  const fields = args.map(toField)
  if (fields.some((item) => item.width !== 1))
    fail('field', [op], `${op} takes fields of one number`, {}, 'validation')
  return fieldNode(op, 1, fields)
}

export type PatternOptions = Readonly<{
  /** Distance between two features, m. */
  size: number
  /** Patterns with different seeds have nothing in common. */
  seed?: number
  /** `ground` (default) depends on x and z, `volume` on the height as well. */
  space?: FieldSpace
  basis?: 'gradient' | 'value'
  /** One of four orientations of the lattice, 0 to 3. */
  turn?: number
}>
export type OctaveOptions = Omit<PatternOptions, 'turn'> &
  Readonly<{
    octaves?: number
    /** Strength of an octave relative to the one before. */
    gain?: number
    /** How much finer each octave is. */
    lacunarity?: number
  }>

/** One octave of lattice noise: nearly always within [-1, 1] around 0. */
const noise = (options: PatternOptions): Scalar => {
  const { size, seed = 0, space = 'ground', basis = 'gradient', turn = 0 } = options
  return fieldNode(
    'noise',
    1,
    [],
    {
      lattice: latticeOf(size, whole(turn, 'turn', 0, 3)) as unknown as Data,
      size,
      seed: whole(seed, 'seed', 0, 1e6),
      basis,
      volume: space === 'volume',
    },
    space,
  )
}
/** Adds up patterns that get finer and weaker. `make` gives the pattern of one octave; the seeds
 * and orientations differ so that lattices do not line up. The sum keeps the deviation of one
 * octave, or with `mean` its range. */
function octaves(
  options: OctaveOptions,
  make: (octave: PatternOptions & Readonly<{ index: number }>) => FieldLike = noise,
  normalize: 'deviation' | 'mean' = 'deviation',
): Scalar {
  const { octaves: count = 6, gain = 0.5, lacunarity = 2, size, seed = 0, ...rest } = options
  whole(count, 'octaves', 1, 24)
  within(gain, 'gain', 0, 1)
  within(lacunarity, 'lacunarity', 1.1, 8)
  const weights = Array.from({ length: count }, (_, i) => gain ** i)
  const total =
    normalize === 'mean' ? weights.reduce((sum, value) => sum + value, 0) : Math.hypot(...weights)
  const parts = weights.map((weight, index) =>
    fields.multiply(
      make({
        ...rest,
        size: size / lacunarity ** index,
        seed: seed + index * 101,
        turn: index % 4,
        index,
      }),
      weight / total,
    ),
  )
  return parts.slice(1).reduce<SpatialField>((sum, item) => fields.add(sum, item), parts[0]) as Scalar
}

/** Operators on values over space. Every result is a field again, and every field can be printed
 * for shaders and evaluated on the CPU. */
export const fields = {
  // ---------------------------------------------------------- sources

  constant: (value: FieldLike): SpatialField => toField(value),
  /** A value that the host supplies for every frame, such as `weather.rain`. */
  input: <const W extends FieldWidth = 1>(id: Id, width: W = 1 as W): SpatialField<W> =>
    fieldNode('input', width, [], { id, width }),
  /** Seconds that the view has run. */
  time: (): Scalar => fields.input('time.seconds'),
  /** World x or z, m. */
  coordinate: (axis: 'x' | 'z'): Scalar => fieldNode('coordinate', 1, [], axis, 'ground'),
  /** Height of the place that is asked for, m. */
  altitude: (): Scalar => fieldNode('coordinate', 1, [], 'y', 'volume'),
  /** What a slot answers, so that fields build on each other without knowing who fills it. The slot
   * `terrain.height` gives heights in the world here. */
  slot<const W extends FieldWidth = 1>(
    id: Id,
    options: Readonly<{ width?: W; space?: 'world' | 'world-xz' }> = {},
  ): SpatialField<W> {
    const ground = /^(terrain|surface|water)\./.test(id)
    const { width = 1 as W, space = ground ? 'world-xz' : 'world' } = options
    return fieldNode(
      'slot',
      width,
      [],
      { id, space, relative: id === 'terrain.height' },
      space === 'world' ? 'volume' : 'ground',
    )
  },
  /** Channels of a raster that `fieldHost` knows, or that passes write and `rasterFeature` places. */
  raster<const W extends FieldWidth = 1>(
    id: Id,
    options: Readonly<{ channel?: number; width?: W; filter?: RasterFilter }> = {},
  ): SpatialField<W> {
    const { channel = 0, width = 1 as W, filter = 'linear' } = options
    whole(channel + width, 'channel', 1, 4)
    return fieldNode('raster', width, [], { id, channel, count: width, filter })
  },
  /** Slope of one channel of a raster along x and z, per metre. */
  rasterGradient: (id: Id, channel = 0): SpatialField<2> =>
    fieldNode('rasterGradient', 2, [], { id, channel: whole(channel, 'channel', 0, 3), count: 1 }),

  // ---------------------------------------------------------- patterns

  noise,
  octaves,
  /** Octaves of noise, with a mean of 0 and the range of one of them. */
  fbm: (options: OctaveOptions): Scalar => octaves(options),
  /** Octaves folded into sharp ridges, from 0 to 1 on the ridges. */
  ridged: (options: OctaveOptions): Scalar =>
    octaves(options, (octave) => fields.subtract(1, fields.absolute(noise(octave))), 'mean'),
  /** Octaves folded into round bumps with sharp valleys, from 0 up. */
  billow: (options: OctaveOptions): Scalar =>
    octaves(options, (octave) => fields.absolute(noise(octave)), 'mean'),
  /** Random points, one per lattice cell, and what they say about a place on the ground. */
  cells(options: Readonly<{ size: number; jitter?: number; seed?: number; turn?: number }>): Readonly<{
    /** Distance to the nearest point in units of `size`. */
    distance: Scalar
    /** Half the lead of the nearest point over the next: 0 on the border between two cells. */
    edge: Scalar
    /** Two numbers from 0 to 1 that are even within a cell. */
    random: Scalar
    other: Scalar
  }> {
    const { size, jitter = 1, seed = 0, turn = 0 } = options
    const made = fieldNode(
      'cells',
      4,
      [],
      {
        lattice: latticeOf(size, whole(turn, 'turn', 0, 3)) as unknown as Data,
        size,
        seed: whole(seed, 'seed', 0, 1e6),
        jitter: within(jitter, 'jitter', 0, 1),
      },
      'ground',
    )
    return {
      distance: fields.component(made, 'x'),
      edge: fields.component(made, 'y'),
      random: fields.component(made, 'z'),
      other: fields.component(made, 'w'),
    }
  },
  /** A line through world points (x, z), for rivers, roads and ridges. */
  path(points: readonly (readonly [x: number, z: number])[]): Readonly<{
    /** Distance from the line, m; positive on its left when z points towards you. */
    side: Scalar
    /** Way along the line to the nearest point on it, m. */
    along: Scalar
  }> {
    whole(points.length, 'points', 2, 256)
    const made = fieldNode('path', 2, [], points as unknown as Data, 'ground')
    return { side: fields.component(made, 'x'), along: fields.component(made, 'y') }
  },
  /** Way on the ground from a place to where the field is asked, m. It is exact near that place,
   * unlike a difference of coordinates. */
  offset: (x: number, z: number): SpatialField<2> => fieldNode('offset', 2, [], [x, z], 'ground'),
  /** Distance on the ground from a place, m. */
  distance: (x: number, z: number): Scalar => fields.length(fields.offset(x, z)),

  // ---------------------------------------------------------- places

  /** Evaluates a field somewhere else: at (x, y, z) plus a vector, or for two components x and z. A
   * vector that varies bends the field, and wind times time moves it. */
  shift<W extends FieldWidth>(field: SpatialField<W>, by: FieldLike): SpatialField<W> {
    const way = toField(by)
    const whole3 =
      way.width === 3 ? way : fields.join(fields.component(way, 'x'), 0, fields.component(way, 'y'))
    return fieldNode('shift', field.width, [field, whole3])
  },
  /** Evaluates a field of a volume at a height for each place, such as on the terrain. */
  drape: <W extends FieldWidth>(field: SpatialField<W>, height: FieldLike): SpatialField<W> =>
    fieldNode('drape', field.width, [field, single('maximum', height, -1e9)], undefined, 'ground'),
  /** Change along x and z per metre, from differences over twice `step` metres. */
  gradient(field: Scalar, step: number): SpatialField<2> {
    within(step, 'step', 1e-3, 1e5)
    const along = (x: number, z: number) =>
      fields.multiply(
        fields.subtract(fields.shift(field, [x, 0, z]), fields.shift(field, [-x, 0, -z])),
        1 / (2 * step),
      )
    return fields.join(along(step, 0), along(0, step)) as SpatialField<2>
  },
  /** How much a place lies below its surroundings at a distance, per metre squared: positive in
   * hollows and negative on ridges. */
  curvature(field: Scalar, step: number): Scalar {
    within(step, 'step', 1e-3, 1e5)
    const around = [
      [step, 0, 0],
      [-step, 0, 0],
      [0, 0, step],
      [0, 0, -step],
    ].map((by) => fields.shift(field, by))
    const sum = around.reduce<SpatialField>((all, item) => fields.add(all, item), toField(0))
    return fields.multiply(fields.subtract(sum, fields.multiply(field, 4)), 1 / step ** 2) as Scalar
  },
  /** A flow without sources or sinks, from a volume of three numbers (Bridson et al. 2007). */
  curl(potential: SpatialField<3>, step: number): SpatialField<3> {
    within(step, 'step', 1e-3, 1e5)
    const change = (axis: number) => {
      const by = [0, 1, 2].map((i) => (i === axis ? step : 0))
      return fields.multiply(
        fields.subtract(
          fields.shift(potential, by),
          fields.shift(
            potential,
            by.map((value) => -value),
          ),
        ),
        1 / (2 * step),
      ) as SpatialField<3>
    }
    const [dx, dy, dz] = [change(0), change(1), change(2)]
    const of = fields.component
    return fields.join(
      fields.subtract(of(dy, 'z'), of(dz, 'y')),
      fields.subtract(of(dz, 'x'), of(dx, 'z')),
      fields.subtract(of(dx, 'y'), of(dy, 'x')),
    ) as SpatialField<3>
  },

  // ---------------------------------------------------------- arithmetic

  add: fold('add'),
  subtract: fold('subtract'),
  multiply: fold('multiply'),
  divide: fold('divide'),
  minimum: fold('minimum'),
  maximum: fold('maximum'),
  /** Minimum with a valley that is rounded over a width. */
  smoothMinimum: (a: FieldLike, b: FieldLike, width: number): SpatialField =>
    combine('smoothMinimum', a, b, within(width, 'width', 1e-9, 1e9)),
  absolute: <A extends FieldLike>(x: A) => combine('absolute', x),
  floor: <A extends FieldLike>(x: A) => combine('floor', x),
  fract: <A extends FieldLike>(x: A) => combine('fract', x),
  exponential: <A extends FieldLike>(x: A) => combine('exponential', x),
  logarithm: <A extends FieldLike>(x: A) => combine('logarithm', x),
  /** Sine of a full turn per unit. */
  sine: <A extends FieldLike>(x: A) => combine('sine', x),
  /** Negative bases count as 0. */
  power: <A extends FieldLike>(x: A, exponent: number) => combine('power', x, exponent),
  clamp: <A extends FieldLike>(x: A, low = 0, high = 1) => combine('clamp', x, low, high),
  /** a where t is 0, b where it is 1. */
  mix: <A extends FieldLike, B extends FieldLike, T extends FieldLike>(a: A, b: B, t: T) =>
    combine('mix', a, b, t),
  /** A soft threshold: 0 at `from`, 1 at `to`, which may also be smaller. */
  smooth(x: FieldLike, from: number, to: number): Scalar {
    if (Math.fround(from) === Math.fround(to))
      fail('field', ['smooth'], 'A threshold needs two different ends', { from, to }, 'validation')
    return from < to ? single('smooth', x, from, to) : fields.subtract(1, single('smooth', x, to, from))
  },
  /** 1 from an edge on, 0 before it. */
  step: (x: FieldLike, edge: FieldLike): Scalar => single('step', x, edge),
  /** Maps the range `from` to the range `to` with a straight line and holds the ends. */
  remap(x: FieldLike, from: readonly [number, number], to: readonly [number, number] = [0, 1]): Scalar {
    if (Math.fround(from[0]) === Math.fround(from[1]))
      fail('field', ['remap'], 'A range needs two different ends', { from: [...from] }, 'validation')
    const t = fields.clamp(fields.multiply(fields.subtract(x, from[0]), 1 / (from[1] - from[0])))
    return fields.add(fields.multiply(t, to[1] - to[0]), to[0]) as Scalar
  },
  /** A smooth curve through points with rising x. It never overshoots and stays level outside. */
  curve(x: FieldLike, points: readonly (readonly [x: number, y: number])[]): Scalar {
    return monotone(points).reduce<Scalar>(
      (before, piece) => fieldNode('piece', 1, [before, toField(x)], piece as unknown as Data),
      toField(points[0][1]) as Scalar,
    )
  },
  /** Shares of several fields that add up to 1, for blending what they stand for. */
  weights(first: Scalar, ...others: readonly Scalar[]): SpatialField {
    const all = fields.maximum(fields.join(first, ...others), 0)
    return fields.divide(all, fields.maximum(sumOf(all), 1e-6))
  },

  // ---------------------------------------------------------- vectors

  /** Puts numbers and vectors next to each other. */
  join(...parts: readonly FieldLike[]): SpatialField {
    const all = parts.map(toField)
    const width = all.reduce((sum, item) => sum + item.width, 0)
    return fieldNode('join', whole(width, 'width', 1, 4) as FieldWidth, all)
  },
  component: (field: SpatialField, name: 'x' | 'y' | 'z' | 'w'): Scalar => {
    whole('xyzw'.indexOf(name), 'component', 0, field.width - 1)
    return field.width === 1 ? (field as Scalar) : fieldNode('components', 1, [field], name)
  },
  length: (field: SpatialField): Scalar => fieldNode('length', 1, [field]),
  normalize: <W extends FieldWidth>(field: SpatialField<W>): SpatialField<W> =>
    fieldNode('normalize', field.width, [field]),
  dot: (a: SpatialField, b: SpatialField): Scalar => {
    if (a.width !== b.width) fail('field', ['dot'], 'dot needs equal widths', {}, 'validation')
    return a.width === 1 ? (fields.multiply(a, b) as Scalar) : fieldNode('dot', 1, [a, b])
  },
} as const
const sumOf = (field: SpatialField): Scalar =>
  fields.dot(field, toField(new Array<number>(field.width).fill(1)))

/** Cubic pieces through points, Fritsch and Carlson 1980. Outside it stays level. */
function monotone(points: readonly (readonly [number, number])[]) {
  if (points.length < 2 || points.some(([x], i) => i > 0 && !(x > points[i - 1][0])))
    fail('field', ['curve'], 'A curve needs at least two points with rising x', {}, 'validation')
  const last = points.length - 1
  const rise = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]))
  const slope = points.map((_, i) =>
    i === 0 || i === last || rise[i - 1] * rise[i] <= 0
      ? 0
      : // The harmonic mean keeps both neighbours monotone.
        (2 * rise[i - 1] * rise[i]) / (rise[i - 1] + rise[i]),
  )
  return points.map(([x, y], i) => {
    if (i === last) return { from: x, c: [y, 0, 0, 0] }
    const h = points[i + 1][0] - x
    return {
      from: x,
      c: [
        y,
        slope[i],
        (3 * rise[i] - 2 * slope[i] - slope[i + 1]) / h,
        (slope[i] + slope[i + 1] - 2 * rise[i]) / h ** 2,
      ],
    }
  })
}
