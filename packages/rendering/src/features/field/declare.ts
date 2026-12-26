import {
  cycle as declareCycle,
  extent,
  f32,
  input,
  lifetime,
  module,
  pass,
  read,
  slot as declareSlot,
  texture,
  vec2f,
  vec2i,
  wgsl,
  write,
} from '../../ir/build'
import { define, feature, type FeaturePart } from '../../ir/compose'
import { fail } from '../../ir/fault'
import { fieldRecordSchema, type FieldRecord } from '../../ir/field-record'
import type {
  ColorFormat,
  Document,
  Feature,
  Id,
  Module,
  Slot,
  Uniform,
  Update,
  Value,
} from '../../ir/types'
import {
  lowerField,
  operatorOf,
  toField,
  type FieldLike,
  type FieldProgram,
  type FieldWidth,
  type SpatialField,
} from './node'
import { noiseModule, pointModule } from './noise'
import { identifier, literal, mathModule, rasterModuleId, typeOf } from './operators'
import type { Grid } from './raster'

/** The shader functions behind the operators. Documents that declare fields contain it. */
export const fieldLibrary: Feature = feature(
  'field.library',
  { category: 'field', description: 'Noise, points and curves that fields are made of.' },
  pointModule,
  noiseModule,
  mathModule,
)

/** Where the slot `id` takes places from: `world` as vec3f, or `world-xz` as vec2f, both relative
 * to the camera. */
export type SlotSpace = 'world' | 'world-xz'
export type FieldContract = Readonly<{
  description?: string
  /** Unit of the values, such as `m/s`. */
  unit?: string
  /** Least and greatest value of a component. Others are cut, so whoever reads it can rely on it. */
  range: readonly [number, number]
  /** `world` by default, and `world-xz` for `terrain.*`, `surface.*` and `water.*`. */
  space?: SlotSpace
  /** Finest detail to show, m. 0 evaluates everything. */
  sampling?: number
  /** Raise it when the field changes its meaning, so that what was derived from it is made again. */
  version?: number
}>
/** Name of the feature that declares a field. */
export const fieldFeatureId = (id: Id): Id => `field.${id}`
/** These slots answer heights relative to the camera, like all positions. Fields and the CPU use
 * heights in the world. */
export const answersRelative = (id: Id): boolean => id === 'terrain.height'

const spaceOf = (id: Id): SlotSpace => (/^(terrain|surface|water)\./.test(id) ? 'world-xz' : 'world')
const signatureOf = (id: Id, space: SlotSpace, width: number) =>
  `fn ${identifier(id)}(p: ${space === 'world' ? 'vec3f' : 'vec2f'}) -> ${typeOf(width)}`

/** Prints a program as statements that end with `return`. `at` is an expression for the place. */
function printProgram(program: FieldProgram, at: string, name: string) {
  const uses = new Set<Id>(['spatial.point'])
  const uniforms: Record<string, Uniform> = {}
  const helpers = new Map<string, string>()
  const helper = (code: string) => {
    if (!helpers.has(code)) helpers.set(code, `${name}_part${helpers.size}`)
    return helpers.get(code)!
  }
  const lines = [`let p_ = ${at};`]
  const placeOf = (step: number) => (step < 0 ? 'p_' : `p${step}`)
  program.steps.forEach((step, i) => {
    const place = placeOf(step.at)
    const args = step.args.map((arg) => `v${arg}`)
    if (step.op.startsWith('place.')) {
      lines.push(`let p${i} = spatial_${step.op.slice('place.'.length)}(${place}, ${args[0]});`)
      return
    }
    const operator = operatorOf(step.op)
    const values = step.values ?? null
    const listed = typeof operator.uses === 'function' ? operator.uses(values) : operator.uses
    listed?.forEach((id) => uses.add(id))
    Object.assign(uniforms, operator.uniforms?.(values))
    const widths = step.args.map((arg) => program.steps[arg].width)
    const code = operator.print({ args, widths, width: step.width, at: place, values, helper })
    lines.push(`let v${i} = ${code};`)
  })
  return {
    body: lines,
    result: `v${program.result}`,
    helpers: [...helpers].map(([code, id]) => code.replaceAll('$name', id)),
    uses: [...uses],
    uniforms,
  }
}

/** Makes the module that answers a slot with a field. */
function fieldModule(id: Id, contract: FieldRecord): Module {
  const { program } = contract
  const { range, space, sampling, width } = contract
  const name = identifier(id)
  const place = space === 'world' ? 'p' : 'vec3f(p.x, 0.0, p.y)'
  const printed = printProgram(program, `spatial_point(${place}, ${literal(sampling)})`, name)
  const limit = (value: number) => (width === 1 ? literal(value) : `${typeOf(width)}(${literal(value)})`)
  const result = `clamp(${printed.result}, ${limit(range[0])}, ${limit(range[1])})`
  return module(fieldFeatureId(id), {
    description: `Evaluates the field ${id}.`,
    fills: id,
    field: contract,
    fieldMeaning: meaningOf(id, contract),
    uses: printed.uses,
    ...(Object.keys(printed.uniforms).length && { uniforms: printed.uniforms }),
    code: [
      ...printed.helpers,
      `${signatureOf(id, space, width)} {`,
      ...printed.body.map((line) => `  ${line}`),
      answersRelative(id)
        ? `  return ${result} - f32(view.cell.y) * 1024.0 - view.origin.y;`
        : `  return ${result};`,
      '}\n',
    ].join('\n'),
  })
}

function recordOf(id: Id, field: SpatialField, contract: FieldContract, area: Grid | null): FieldRecord {
  const { range, unit = null, space = spaceOf(id), sampling = 0 } = contract
  if (!(range[0] < range[1] && range.every(Number.isFinite)))
    fail('field', [id, 'range'], `The field ${id} needs a finite range that rises`, {}, 'validation')
  if (field.space === 'volume' && space === 'world-xz')
    fail(
      'field',
      [id, 'space'],
      `${id} knows x and z only, but the field depends on the height. Use fields.drape to choose one`,
      {},
      'validation',
    )
  return fieldRecordSchema.parse({
    program: lowerField(field),
    width: field.width,
    range,
    unit,
    space,
    sampling,
    area: area && [
      ...area.origin,
      area.origin[0] + (area.columns - 1) * area.spacing,
      area.origin[1] + (area.rows - 1) * area.spacing,
    ],
  })
}
const defaultUnit = (id: Id) =>
  ['environment.moisture', 'environment.wetness', 'environment.snow'].includes(id)
    ? 'normalized'
    : 'unspecified'
function meaningOf(id: Id, record: FieldRecord) {
  const { width, space, unit, range } = record
  return { quantity: id, width, space, unit: unit ?? defaultUnit(id), range }
}
const describedAs = (id: Id, { description, version = 1 }: FieldContract) => ({
  category: 'field',
  description: description ?? `The field ${id}.`,
  version,
})

/** Answers a slot such as `environment.moisture` with a field, for shaders and, through
 * `hostField`, for the CPU. With `slot` it declares the slot as well, for fields of your own. */
export function declareField(
  id: Id,
  field: FieldLike,
  contract: FieldContract & Readonly<{ slot?: boolean }>,
): Document {
  const made = toField(field)
  const record = recordOf(id, made, contract, null)
  return define(
    fieldFeatureId(id),
    fieldLibrary,
    feature(
      fieldFeatureId(id),
      describedAs(id, contract),
      ...(contract.slot ? [fieldSlot(id, { ...contract, width: made.width })] : []),
      fieldModule(id, record),
    ),
  )
}

/** Declares a slot that a field can fill. Until then it answers `fallback` everywhere. */
export function fieldSlot(
  id: Id,
  options: Readonly<{
    range?: readonly [number, number]
    description?: string
    unit?: string
    space?: SlotSpace
    width?: FieldWidth
    fallback?: number
  }>,
): Slot {
  const { description, unit, space = spaceOf(id), width = 1, fallback = 0 } = options
  return declareSlot(id, {
    description: description ?? `The field ${id}.`,
    signature: signatureOf(id, space, width),
    fallback: `return ${width === 1 ? literal(fallback) : `${typeOf(width)}(${literal(fallback)})`};`,
    space,
    ...(unit && { unit }),
    ...(options.range && {
      fieldMeaning: { quantity: id, width, space, unit: unit ?? defaultUnit(id), range: options.range },
    }),
  })
}

const formats = {
  half: { 1: 'r16float', 2: 'rg16float', 3: 'rgba16float', 4: 'rgba16float' },
  full: { 1: 'r32float', 2: 'rg32float', 3: 'rgba32float', 4: 'rgba32float' },
  byte: { 1: 'r8unorm', 2: 'rg8unorm', 3: 'rgba8unorm', 4: 'rgba8unorm' },
} as const satisfies Record<string, Record<FieldWidth, ColorFormat>>
export type RasterPrecision = keyof typeof formats
export const rasterFormat = (channels: FieldWidth, precision: RasterPrecision): ColorFormat =>
  formats[precision][channels]

/** Answers a slot with a field that is evaluated once per texel of an area and then only looked up.
 * It pays off when many pixels ask for a costly field. The CPU evaluates the field itself. */
export function bakeField(
  id: Id,
  field: FieldLike,
  contract: FieldContract &
    Readonly<{
      slot?: boolean
      /** Beyond its borders the values of the border count. */
      area: Grid
      /** When it is made again: once by default. */
      update?: Update
      /** Blends between the last two results of a slow update. */
      interpolate?: boolean
      precision?: RasterPrecision
    }>,
): Document {
  const { area, update, interpolate, precision = 'half' } = contract
  const made = toField(field)
  if (made.space === 'volume')
    fail('field', [id], 'Only fields over the ground can be baked. Use fields.drape', {}, 'validation')
  const map = `${fieldFeatureId(id)}.map`
  const record = recordOf(id, made, contract, area)
  const inner = printProgram(record.program, 'at', 'baked')
  const corner = splitGrid(area)
  const channels = ['x', 'y', 'z', 'w'].slice(0, made.width).join('')
  const lookup = `raster_${identifier(map)}_linear(p_)${made.width === 1 ? '.x' : `.${channels}`}`
  const space = record.space === 'world' ? 'p' : 'vec3f(p.x, 0.0, p.y)'
  return define(
    fieldFeatureId(id),
    fieldLibrary,
    feature(
      fieldFeatureId(id),
      describedAs(id, contract),
      ...(contract.slot ? [fieldSlot(id, { ...contract, width: made.width })] : []),
      texture(map, {
        description: `The field ${id}, one texel per sample.`,
        format: rasterFormat(made.width, precision),
        size: extent.fixed(area.columns, area.rows),
        lifetime: lifetime.persistent(),
      }),
      declareCycle(map, {
        update: update ?? { kind: 'once' },
        ...(interpolate && { interpolate: true }),
      }),
      pass.image(map, {
        description: `Evaluates the field ${id}.`,
        cycle: map,
        writes: [write(map, { as: 'baked_value' })],
        uniforms: {
          ...inner.uniforms,
          bake_cell: vec2i(corner.cell),
          bake_local: vec2f(corner.local, 'm'),
          bake_spacing: f32(area.spacing, 'm'),
        },
        program: {
          uses: inner.uses,
          code: [
            ...inner.helpers,
            'fn kernel(id: vec3u) -> Out {',
            '  let place = u.bake_local + vec2f(id.xy) * u.bake_spacing;',
            '  let at = SpatialPoint(vec3i(u.bake_cell.x, 0, u.bake_cell.y), vec3f(place.x, 0.0, place.y),',
            `    max(u.bake_spacing, ${literal(record.sampling)}));`,
            ...inner.body.map((line) => `  ${line}`),
            `  return Out(${wideOf(inner.result, made.width)});`,
            '}\n',
          ].join('\n'),
        },
      }),
      rasterModule(map, corner, interpolate),
      module(fieldFeatureId(id), {
        description: `Looks the field ${id} up.`,
        fills: id,
        field: record,
        fieldMeaning: meaningOf(id, record),
        uses: ['spatial.point', rasterModuleId(map)],
        code: [
          `${signatureOf(id, record.space, made.width)} {`,
          `  let p_ = spatial_point(${space}, 0.0);`,
          `  return ${answersRelative(id) ? `${lookup} - f32(view.cell.y) * 1024.0 - view.origin.y` : lookup};`,
          '}\n',
        ].join('\n'),
      }),
    ),
  )
}
const wideOf = (value: string, width: number) =>
  width === 4 ? value : `vec4f(${value}${', 0.0'.repeat(4 - width)})`

/** The first sample as whole cells and metres inside, so that shaders subtract it exactly. */
export function splitGrid({ origin, spacing }: Pick<Grid, 'origin' | 'spacing'>) {
  const cell = origin.map((value) => Math.floor(value / 1024))
  return { cell, local: origin.map((value, i) => value - cell[i] * 1024), scale: 1 / spacing }
}
type Placement = Readonly<{
  cell: Value | ReturnType<typeof input>
  local: Value | ReturnType<typeof input>
  scale: Value | ReturnType<typeof input>
}>

/** Makes the functions that read a texture at places of the world. */
function rasterModule(id: Id, { cell, local, scale }: Placement, blend = false): Module {
  const name = `raster_${identifier(id)}`
  const bound = `${name}_texels`
  const load = (from: string) => `textureLoad(${from}, clamp(at, vec2i(0), size - 1), 0)`
  return module(rasterModuleId(id), {
    description: `Reads ${id} at places of the world.`,
    uses: ['spatial.point'],
    reads: [read(id, { as: bound, ...(blend && { blend: true as const }) })],
    uniforms: {
      [`${name}_cell`]: vec2i(cell),
      [`${name}_local`]: vec2f(local, 'm'),
      [`${name}_scale`]: f32(scale, '1/m'),
    },
    code: wgsl`
      fn ${name}_load(at: vec2i) -> vec4f {
        let size = vec2i(textureDimensions(${bound}, 0));
        return ${blend ? `mix(${load(bound)}, ${load(`${bound}_next`)}, mix_${bound})` : load(bound)};
      }
      /** The place in samples. */
      fn ${name}_place(p: SpatialPoint) -> vec2f {
        let away = vec2f(p.cell.xz - u.${name}_cell) * 1024.0 + (p.place.xz - u.${name}_local);
        return clamp(away * u.${name}_scale, vec2f(0.0), vec2f(textureDimensions(${bound}, 0) - 1u));
      }
      fn ${name}_nearest(p: SpatialPoint) -> vec4f {
        return ${name}_load(vec2i(floor(${name}_place(p) + 0.5)));
      }
      fn ${name}_linear(p: SpatialPoint) -> vec4f {
        let q = ${name}_place(p);
        let f = fract(q);
        let i = vec2i(floor(q));
        return mix(
          mix(${name}_load(i), ${name}_load(i + vec2i(1, 0)), f.x),
          mix(${name}_load(i + vec2i(0, 1)), ${name}_load(i + vec2i(1, 1)), f.x), f.y);
      }
      /** Catmull-Rom spline through the samples. */
      fn ${name}_cubic(p: SpatialPoint) -> vec4f {
        let q = ${name}_place(p);
        let f = fract(q);
        let i = vec2i(floor(q));
        let a = f * (-0.5 + f * (1.0 - 0.5 * f));
        let b = 1.0 + f * f * (-2.5 + 1.5 * f);
        let c = f * (0.5 + f * (2.0 - 1.5 * f));
        let d = f * f * (-0.5 + 0.5 * f);
        var sum = vec4f(0.0);
        for (var k = -1; k < 3; k++) {
          let row = ${name}_load(i + vec2i(-1, k)) * a.x + ${name}_load(i + vec2i(0, k)) * b.x
            + ${name}_load(i + vec2i(1, k)) * c.x + ${name}_load(i + vec2i(2, k)) * d.x;
          sum += row * select(select(select(d.y, c.y, k == 1), b.y, k == 0), a.y, k == -1);
        }
        return sum;
      }
      /** Slope of one channel along x and z. */
      fn ${name}_gradient(p: SpatialPoint, channel: i32) -> vec2f {
        let q = ${name}_place(p);
        let f = fract(q);
        let i = vec2i(floor(q));
        var sum = vec2f(0.0);
        for (var k = 0; k < 4; k++) {
          let c = vec2i(k & 1, k >> 1);
          let w = mix(1.0 - f, f, vec2f(c));
          sum += w.x * w.y * vec2f(
            ${name}_load(i + c + vec2i(1, 0))[channel] - ${name}_load(i + c - vec2i(1, 0))[channel],
            ${name}_load(i + c + vec2i(0, 1))[channel] - ${name}_load(i + c - vec2i(0, 1))[channel]);
        }
        return sum * 0.5 * u.${name}_scale;
      }
    `,
  })
}

/** What a feature needs to show a raster that `fieldHost` supplies: the texture, its upload and the
 * module that `fields.raster(id)` calls. */
export function rasterParts(
  id: Id,
  options: Readonly<{
    /** Largest number of samples along x and z. The host may supply fewer. */
    size: readonly [number, number]
    channels?: FieldWidth
    /** `half` floats by default; `byte` holds shares from 0 to 1. */
    precision?: RasterPrecision
    description?: string
    meaning?: string
  }>,
): readonly FeaturePart[] {
  const { size, channels = 1, precision = 'half', description, meaning } = options
  const host = (what: string) => input(`${rasterModuleId(id)}.${what}`)
  return [
    texture(id, {
      description: description ?? 'Values over the ground from the host.',
      format: rasterFormat(channels, precision),
      size: extent.fixed(size[0], size[1]),
      lifetime: lifetime.external('world'),
      ...(meaning && { meaning }),
    }),
    pass.host(`${id}.upload`, {
      description: `Uploads what changed in ${id}.`,
      operation: 'field.upload',
      writes: [write(id, { mode: 'modify' })],
    }),
    rasterModule(id, { cell: host('cell'), local: host('local'), scale: host('scale') }),
  ]
}

/** Makes a raster of the host available to fields as `fields.raster(id)`. */
export const rasterFeature = (id: Id, options: Parameters<typeof rasterParts>[1]): Document =>
  define(
    `raster.${id}`,
    fieldLibrary,
    feature(
      `raster.${id}`,
      { category: 'field', description: options.description ?? `The raster ${id}.` },
      ...rasterParts(id, options),
    ),
  )
/** Makes a texture that passes write, such as a simulation, available as `fields.raster(id)`. The
 * grid says where in the world its texels lie. The CPU cannot read it. */
export const placedTexture = (id: Id, grid: Grid): Document =>
  define(
    `raster.${id}`,
    fieldLibrary,
    feature(
      `raster.${id}`,
      { category: 'field', description: `Places the texture ${id} in the world.` },
      rasterModule(id, splitGrid(grid)),
    ),
  )
