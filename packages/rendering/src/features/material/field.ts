import { input as hostInput, f32 } from '../../ir/build'
import type { Id } from '../../ir/types'
import { fail } from '../../ir/fault'
import {
  fieldNode,
  inputName,
  literal,
  node,
  toField,
  vector,
  whole,
  within,
  type Field,
  type FieldLike,
  type Node,
  type Point,
} from './node'
import { point, size } from './point'

const values = { uses: ['field.values'] }
const noise = { uses: ['field.noise'] }
const readings = { uses: ['field.readings'] }

const unary = (op: string, code: string) => (x: FieldLike) =>
  fieldNode(code, [toField(x)], { ...values, op })
/** Applies a function of two fields from left to right. */
const folded =
  (name: string) =>
  (first: FieldLike, ...others: readonly FieldLike[]): Field =>
    others.reduce<Field>(
      (sum, item) => fieldNode(`${name}($0, $1)`, [sum, toField(item)], { ...values, op: name }),
      toField(first),
    )

export type Basis = 'value' | 'gradient' | 'simplex'
const bases = { value: 0, gradient: 1, simplex: 2 } as const
const forms = { plain: 0, ridged: 1, billow: 2 } as const

export type NoiseOptions = Readonly<{
  /** Distance between two features of the coarsest octave, m. */
  size: number
  /** Where it is evaluated. World space by default. */
  at?: Point
  /** Octaves, each finer than the last. Those smaller than a pixel cost nothing. */
  octaves?: number
  /** Strength of an octave relative to the one before. */
  gain?: number
  /** How much finer each octave is. */
  lacunarity?: number
  basis?: Basis
  /** Patterns with different seeds have nothing in common. */
  seed?: number
}>
// Keep the same lowering for literal and host-bound seeds.
export function seededCode(op: 'fractal' | 'cells', args: readonly number[], seed: string) {
  if (op === 'cells')
    return `cells_find($0, ${size(args[0])}, ${literal(within(args[1], 'jitter', 0, 1))}, ${seed})`
  const [basis, form, spacing, octaves, gain, lacunarity] = args
  const numbers = [
    `${basis}u`,
    `${form}u`,
    size(spacing),
    whole(octaves, 'octaves', 1, 16),
    literal(within(gain, 'gain', 0, 1)),
    literal(within(lacunarity, 'lacunarity', 1.1, 8)),
    seed,
  ]
  return `noise_fractal($0, ${numbers.join(', ')})`
}
function fractal(form: keyof typeof forms, options: NoiseOptions, octaves: number): Field {
  const { at = point.world(), basis = 'simplex', gain = 0.5, lacunarity = 2.03, seed = 0 } = options
  const count = options.octaves ?? octaves
  const literals = [bases[basis], forms[form], options.size, count, gain, lacunarity, seed]
  return fieldNode(seededCode('fractal', literals, whole(seed, 'seed', 0, 1e6) + 'u'), [at], {
    ...noise,
    operation: {
      op: 'field.fractal@1',
      params: { size: options.size, basis, seed, form, gain, lacunarity, octaves: count },
    },
    op: 'fractal',
    literals,
  })
}

/** Random points, one per lattice cell, and what they say about a place. */
export type Cells = Readonly<{
  /** Distance to the nearest point in units of `size`: 0 at the point, rarely above 1. */
  distance: Field
  /** Half the lead of the nearest point over the next one, in units of `size`: 0 on the borders
   * between cells, up to about 0.5 inside. */
  edge: Field
  /** A number from 0 to 1 that is even within a cell. Each `salt` gives other numbers. */
  random: (salt?: number) => Field
  /** A plane through each cell that is tilted its own way, around 0.5. */
  facet: (salt?: number) => Field
}>
export type Tiles = Readonly<{
  /** Distance from the border of the tile, m. */
  edge: Field
  random: (salt?: number) => Field
}>

/** Parallel lines through space. */
export type Stripes = Readonly<{
  /** Signed distance to the nearest line, m. */
  distance: Field
  /** A number from 0 to 1 that belongs to the nearest line. */
  random: (salt?: number) => Field
}>

const slotFunction = (id: Id) => id.replace(/\W/g, '_')

/** Values over space. Every one knows its own gradient, so any of them can be a relief, and fades
 * out where a pixel grows larger than its details, so none of them flickers. */
export const field = {
  // ---------------------------------------------------------- generators

  constant: (value: number): Field => toField(value),
  /** One octave of noise, nearly always within [-1, 1] around 0. */
  noise: (options: Omit<NoiseOptions, 'octaves' | 'gain' | 'lacunarity'>): Field =>
    fractal('plain', options, 1),
  /** Octaves of noise added up, with the same range as one of them. */
  fbm: (options: NoiseOptions): Field => fractal('plain', options, 5),
  /** Octaves folded into sharp ridges. From 0 in the valleys to 1 on the ridges. */
  ridged: (options: NoiseOptions): Field => fractal('ridged', options, 5),
  /** Octaves folded into round bumps with sharp valleys. From 0 up, rarely above 1. */
  billow: (options: NoiseOptions): Field => fractal('billow', options, 5),
  /** Cellular noise (Worley). `jitter` 0 is a regular grid and 1 fully random. */
  cells(options: Readonly<{ size: number; at?: Point; jitter?: number; seed?: number }>): Cells {
    const { at = point.world(), jitter = 1, seed = 0 } = options
    const literals = [options.size, jitter, seed]
    const cells = node('cells', seededCode('cells', literals, whole(seed, 'seed', 0, 1e6) + 'u'), [at], {
      ...noise,
      operation: { op: 'field.cells@1', params: { size: options.size, jitter, seed } },
      op: 'cells',
      literals,
    })
    return {
      distance: fieldNode('cells_distance($0)', [cells], { ...noise, op: 'distance' }),
      edge: fieldNode('cells_edge($0)', [cells], { ...noise, op: 'edge' }),
      random: (salt = 0) =>
        fieldNode(`cells_random($0, ${whole(salt, 'salt', 0, 1000)}u)`, [cells], {
          ...noise,
          op: 'random',
          literals: [salt],
        }),
      facet: (salt = 0) =>
        fieldNode(`cells_facet($0, ${whole(salt, 'salt', 0, 1000)}u)`, [cells], {
          ...noise,
          op: 'facet',
          literals: [salt],
        }),
    }
  },
  /** Rows of rectangles in a plane of the point. `shift` moves each row
   * by that share of a width against the one before. */
  tiles(
    options: Readonly<{
      size: readonly [width: number, height: number]
      plane?: 'xy' | 'xz' | 'zy'
      shift?: number
      at?: Point
      seed?: number
    }>,
  ): Tiles {
    const { at = point.world(), plane = 'xz', shift = 0, seed = 0 } = options
    const axes = { xy: '0, 1', xz: '0, 2', zy: '2, 1' }[plane]
    const [width, height] = options.size.map(size)
    const tiles = node(
      'tiles',
      `tiles_find($0, ${axes}, vec2f(${width}, ${height}), ${literal(within(shift, 'shift', 0, 1))}, ${whole(seed, 'seed', 0, 1e6)}u)`,
      [at],
      {
        ...noise,
        op: 'tiles',
        literals: [...{ xy: [0, 1], xz: [0, 2], zy: [2, 1] }[plane], ...options.size, shift, seed],
      },
    )
    return {
      edge: fieldNode('($0).edge', [tiles], { ...noise, op: 'edge' }),
      random: (salt = 0) =>
        fieldNode(`tiles_random($0, ${whole(salt, 'salt', 0, 1000)}u)`, [tiles], {
          ...noise,
          op: 'random',
          literals: [salt],
        }),
    }
  },
  /** Parallel waves from -1 to 1. `shift` moves them along by a number of waves, so a field
   * there makes them wander. */
  waves(
    options: Readonly<{
      direction: readonly [number, number, number]
      /** Distance between two crests, m. */
      length: number
      shift?: FieldLike
      at?: Point
    }>,
  ): Field {
    const { direction, at = point.world(), shift = 0 } = options
    const along = wavevector(direction, options.length)
    return fieldNode(`noise_waves($0, ${along}, $1, pixel)`, [at, toField(shift)], {
      ...noise,
      op: 'waves',
      literals: [...direction, options.length],
    })
  },
  /** Lines across a direction, `spacing` metres apart. `shift` moves them by a number of spacings.
   * If it does not depend on the direction itself, the lines wander but never turn back, meet or
   * close, as fractures and drips do. */
  stripes(
    options: Readonly<{
      direction: readonly [number, number, number]
      spacing: number
      shift?: FieldLike
      at?: Point
      seed?: number
    }>,
  ): Stripes {
    const { at = point.world(), shift = 0, seed = 0 } = options
    const along = wavevector(options.direction, options.spacing)
    const stripes = node(
      'stripes',
      `stripes_find($0, ${along}, ${size(options.spacing)}, $1, ${whole(seed, 'seed', 0, 1e6)}u)`,
      [at, toField(shift)],
      { ...noise, op: 'stripes', literals: [...options.direction, options.spacing, seed] },
    )
    return {
      distance: fieldNode('($0).distance', [stripes], { ...noise, op: 'distance' }),
      random: (salt = 0) =>
        fieldNode(`stripes_random($0, ${whole(salt, 'salt', 0, 1000)}u)`, [stripes], {
          ...noise,
          op: 'random',
          literals: [salt],
        }),
    }
  },
  /** One coordinate of a point, m. In world space it loses digits far from the origin. */
  coordinate: (axis: 'x' | 'y' | 'z', at: Point = point.world()): Field =>
    fieldNode(`point_coordinate($0, ${'xyz'.indexOf(axis)})`, [at], {
      uses: ['field.points'],
      op: 'coordinate',
      literals: ['xyz'.indexOf(axis)],
    }),

  // ---------------------------------------------------------- readings

  /** Height above the origin of the world, m. */
  altitude: (): Field => field.coordinate('y'),
  /** Cosine between the normal of the mesh and a direction: 1 where it faces that way. For the
   * normal of a composed surface see `surface.facing`. */
  facing: (direction: readonly [number, number, number] = [0, 1, 0]): Field => {
    if (!Math.hypot(...direction))
      fail('parameter', ['direction'], 'Expected a nonzero direction', {}, 'validation')
    return fieldNode(`field_facing(input.normal, normalize(${vector(direction, 'direction')}))`, [], {
      ...readings,
      op: 'facing',
      literals: direction,
    })
  },
  /** Mean curvature of the mesh, 1/m. Positive on edges, negative in hollows. */
  curvature: (): Field => fieldNode('field_curvature(input)', [], { ...readings, derives: true }),
  /** One channel of the vertex colour. */
  vertex: (channel: 'r' | 'g' | 'b' | 'a'): Field =>
    fieldNode(`field_constant(input.color.${channel})`, [], values),
  /** A number of the row in `scene.surfaces`: `extra[index]` of the surface. */
  extra: (index: number): Field =>
    fieldNode(`field_extra(input, ${whole(index, 'index', 0, 7)}u)`, [], readings),
  /** A number from 0 to 1 that belongs to the instance. */
  instance: (salt = 0): Field =>
    fieldNode(`field_random(input, ${whole(salt, 'salt', 0, 1000)}u)`, [], readings),
  /** A number that the host supplies for every frame, such as `weather.rain`. */
  input(id: Id): Field {
    const name = inputName(id)
    return fieldNode(`field_constant(u.${name})`, [], {
      ...values,
      op: 'input',
      input: id,
      uniforms: { [name]: f32(hostInput(id)) },
    })
  },
  /** A field of the running world: a slot `a.b` with the signature `fn a_b(p: vec3f) -> f32`,
   * such as `environment.moisture`. */
  slot: (id: Id): Field =>
    fieldNode(`field_constant(${slotFunction(id)}(input.position))`, [], {
      uses: ['field.values', id],
      op: 'slot',
      input: id,
    }),

  // ---------------------------------------------------------- arithmetic

  add: folded('field_add'),
  subtract: folded('field_subtract'),
  multiply: folded('field_multiply'),
  divide: folded('field_divide'),
  minimum: folded('field_minimum'),
  maximum: folded('field_maximum'),
  /** Minimum with a rounded valley of the given width. */
  smoothMinimum: (a: FieldLike, b: FieldLike, width: number): Field =>
    fieldNode(
      `field_smooth_minimum($0, $1, ${literal(within(width, 'width', 1e-6, 1e6))})`,
      [toField(a), toField(b)],
      { ...values, op: 'smoothMinimum', literals: [width] },
    ),
  absolute: unary('absolute', 'field_absolute($0)'),
  /** Distance to the place where a field is 0, m. It holds near that place, and turns any contour
   * into a line of even width. */
  distanceToZero: unary('distanceToZero', 'field_to_zero($0)'),
  /** A line along the contour where a field is 0: 1 on it, 0 beside it. `width` may be a field, and
   * the line ends where it falls to 0. Lines thinner than a pixel fade instead of flickering. */
  line: (x: Field, width: FieldLike, softness = 0): Field =>
    fieldNode(
      `field_line($0, max(($1).value, 0.0), ${literal(within(softness, 'softness', 0, 1e5))}, pixel)`,
      [x, toField(width)],
      { ...values, op: 'line', literals: [softness] },
    ),
  /** 1 - x. */
  invert: unary('invert', 'field_subtract(field_constant(1.0), $0)'),
  /** Sine of a full turn per unit. */
  sine: unary('sine', 'field_sine($0)'),
  power: (x: FieldLike, exponent: number): Field =>
    fieldNode(`field_power($0, ${literal(exponent, 'exponent')})`, [toField(x)], {
      ...values,
      op: 'power',
      literals: [exponent],
    }),
  clamp: (x: FieldLike, low = 0, high = 1): Field =>
    fieldNode(`field_clamp($0, ${literal(low)}, ${literal(high)})`, [toField(x)], {
      ...values,
      op: 'clamp',
      literals: [low, high],
    }),
  /** a where t is 0, b where it is 1. */
  mix: (a: FieldLike, b: FieldLike, t: FieldLike): Field =>
    fieldNode('field_mix($0, $1, $2)', [toField(a), toField(b), toField(t)], {
      ...values,
      op: 'mix',
      literals: [],
    }),
  /** Maps the range `from` to the range `to` with a straight line and holds the ends. */
  remap(x: FieldLike, from: readonly [number, number], to: readonly [number, number] = [0, 1]): Field {
    const line = fieldNode(`field_linear($0, ${range(from)})`, [toField(x)], {
      ...values,
      op: 'linear',
      literals: [...from],
    })
    return to[0] === 0 && to[1] === 1 ? line : field.add(field.multiply(line, to[1] - to[0]), to[0])
  },
  /** A soft threshold: 0 at `from`, 1 at `to`, which may also be smaller. It never gets sharper
   * than a pixel, so close limits give a clean edge. */
  smooth: (x: FieldLike, from: number, to: number): Field =>
    fieldNode(`field_smooth($0, ${range([from, to])}, pixel)`, [toField(x)], {
      ...values,
      op: 'smooth',
      literals: [from, to],
    }),
  /** A smooth curve through points with rising x. It never overshoots between two of them. */
  curve(x: FieldLike, points: readonly (readonly [x: number, y: number])[]): Field {
    const pieces = monotone(points)
    const source = toField(x)
    return pieces.reduce<Field>(
      (before, { from, c }) =>
        fieldNode(`field_piece($0, $1, ${literal(from)}, ${vector(c, 'curve')})`, [before, source], {
          ...values,
          op: 'piece',
          literals: [from, ...c],
        }),
      toField(points[0][1]),
    )
  },
} as const

/** The direction, made one over the length long. */
function wavevector(direction: readonly [number, number, number], length: number): string {
  const norm = Math.hypot(...direction) * within(length, 'length', 1e-5, 1e5)
  const scale = 1 / within(norm, 'direction', 1e-9, Infinity)
  return vector(
    direction.map((value) => value * scale),
    'direction',
  )
}
function range([a, b]: readonly [number, number]): string {
  if (Math.fround(a) === Math.fround(b))
    fail('parameter', ['from'], 'A range needs two different ends', { from: a, to: b }, 'validation')
  return `${literal(a)}, ${literal(b)}`
}

/** Cubic pieces through points, Fritsch and Carlson 1980. Outside it stays level. */
export function monotone(points: readonly (readonly [number, number])[]) {
  if (points.length < 2 || points.some(([x], i) => i > 0 && !(x > points[i - 1][0])))
    fail('parameter', ['curve'], 'A curve needs at least two points with rising x', {}, 'validation')
  const last = points.length - 1
  const rise = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]))
  const slope = points.map((_, i) => {
    if (i === 0 || i === last || rise[i - 1] * rise[i] <= 0) return 0
    // The harmonic mean keeps both neighbours monotone.
    return (2 * rise[i - 1] * rise[i]) / (rise[i - 1] + rise[i])
  })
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

/** Shares from 0 to 1 that say where a layer lies. They are fields, so all of `field` works on
 * them, and these names only say what is meant. */
export const mask = {
  /** Where the world is higher than `from`, fully from `to` on, m. Swap them for lowlands. */
  height: (from: number, to: number): Field => field.smooth(field.altitude(), from, to),
  /** Where the mesh is flat: 1 up to `full` degrees of slope, 0 from `none` on. */
  slope: (full = 25, none = 45): Field => slopeOf(field.facing(), full, none),
  /** On edges with a radius below `radius` metres, or in such hollows. */
  curvature: (radius: number, where: 'edges' | 'hollows' = 'edges'): Field =>
    field.smooth(
      field.curvature(),
      0,
      (where === 'edges' ? 1 : -1) / within(radius, 'radius', 1e-6, 1e6),
    ),
  /** Patches of noise. About `share` of the area is covered. */
  noise(options: NoiseOptions & Readonly<{ share?: number; softness?: number }>): Field {
    const { share = 0.5, softness = 0.2, ...rest } = options
    // The values are close to normally distributed with a deviation of 1/3.
    const middle = -quantile(within(share, 'share', 0.001, 0.999)) / 3
    return field.smooth(field.fbm(rest), middle - softness / 2, middle + softness / 2)
  },
  /** Painted by an artist into the vertex colours. */
  vertex: (channel: 'r' | 'g' | 'b' | 'a'): Field => field.vertex(channel),
  /** The state of the running world, such as `environment.moisture`. */
  slot: (id: Id): Field => field.clamp(field.slot(id)),
  /** All masks together. */
  multiply: field.multiply,
  /** Either mask, never more than 1. */
  add: (...masks: readonly [FieldLike, ...FieldLike[]]): Field => field.clamp(field.add(...masks)),
  invert: field.invert,
  remap: field.remap,
} as const

/** 1 where the cosine to a direction stays below the angle `full`, 0 above `none`, in degrees. */
export const slopeOf = (cosine: Node<'field'>, full: number, none: number): Field =>
  field.smooth(cosine, Math.cos((none * Math.PI) / 180), Math.cos((full * Math.PI) / 180))

/** Quantile of the normal distribution, by bisection of its integral. */
function quantile(share: number): number {
  const below = (x: number) => {
    const t = 1 / (1 + 0.3275911 * Math.abs(x) * Math.SQRT1_2)
    const tail =
      t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))))
    const half = 0.5 * tail * Math.exp((-x * x) / 2)
    return x > 0 ? 1 - half : half
  }
  let [low, high] = [-4, 4]
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2
    if (below(middle) < share) low = middle
    else high = middle
  }
  return (low + high) / 2
}
