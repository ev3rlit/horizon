import { evaluationSchema, surfaceGraphSchema } from './execution-record'
import { z } from 'zod'
import { violation } from './parameters'
import { fieldRecordSchema, type FieldRecord } from './field-record'
import type * as ir from './types'

const id = z
  .string()
  .max(128)
  .regex(/^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9][A-Za-z0-9_-]*)*$/)
  .describe('Dotted lower-camel name such as scene.depth')
export const idSchema = id
const channels = z
  .array(
    z
      .strictObject({
        quantity: id,
        encoding: id,
        space: id,
      })
      .readonly(),
  )
  .min(1)
  .readonly()
const fieldMeaning = z
  .strictObject({
    quantity: id,
    unit: z.string().min(1),
    width: z.int().min(1).max(4),
    space: z.enum(['world', 'world-xz']),
    range: z.tuple([z.number(), z.number()]).readonly(),
  })
  .readonly()
const name = z
  .string()
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_]*$/)
  .describe('Identifier in shader code')
const count = z.int().positive()
const index = z.int().nonnegative()
const list = <T extends z.ZodType>(item: T) => z.array(item).readonly()
const record = <T extends z.ZodType>(item: T) => z.record(name, item).readonly()

const hasLength = (type: string) => /,[1-9]\d*>$/.test(type)
/** Schema of the type of a uniform or a buffer field. */
export const valueTypeSchema = z.union([
  z.enum([
    'f32',
    'i32',
    'u32',
    'vec2f',
    'vec3f',
    'vec4f',
    'vec2i',
    'vec3i',
    'vec4i',
    'vec2u',
    'vec3u',
    'vec4u',
    'mat3x3f',
    'mat4x4f',
  ]),
  z.templateLiteral(['array<vec4f,', z.int(), '>']).refine(hasLength, 'An array needs a length above 0'),
  z
    .templateLiteral(['array<mat4x4f,', z.int(), '>'])
    .refine(hasLength, 'An array needs a length above 0'),
])
export const inputSchema = z.strictObject({ kind: z.literal('input'), id }).readonly()
const valueSchema = z.union([z.number(), list(z.number())])
const amount = z.union([index, inputSchema])
export const uniformSchema = z
  .strictObject({
    type: valueTypeSchema,
    value: z.union([valueSchema, inputSchema]),
    unit: z.string().optional(),
  })
  .readonly()
const uniforms = record(uniformSchema)

export const formatSchema = z.enum([
  'r8unorm',
  'rg8unorm',
  'rgba8unorm',
  'rgba8unorm-srgb',
  'rgb10a2unorm',
  'r16float',
  'rg16float',
  'rgba16float',
  'r32float',
  'rg32float',
  'rgba32float',
  'r32uint',
  'rg32uint',
  'rgba32uint',
  'rgba8uint',
  'depth32float',
  'depth16unorm',
])
export const extentSchema = z.discriminatedUnion('kind', [
  z
    .strictObject({
      kind: z.literal('fixed'),
      width: count,
      height: count,
      depth: count.optional(),
    })
    .readonly(),
  z
    .strictObject({
      kind: z.literal('relative'),
      to: id,
      scale: z.tuple([count, count]).readonly(),
      depth: count.optional(),
    })
    .readonly(),
])
export const lifetimeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('transient') }).readonly(),
  z.strictObject({ kind: z.literal('frame') }).readonly(),
  z.strictObject({ kind: z.literal('history'), frames: z.int().min(1).max(8) }).readonly(),
  z
    .strictObject({ kind: z.literal('persistent'), scope: z.enum(['view', 'world', 'shared']) })
    .readonly(),
  z.strictObject({ kind: z.literal('external'), scope: z.enum(['view', 'world', 'shared']) }).readonly(),
])
export const textureSchema = z
  .strictObject({
    kind: z.literal('texture'),
    id,
    description: z.string().optional(),
    format: formatSchema,
    size: extentSchema,
    shape: z.enum(['2d', '2d-array', '3d', 'cube']).optional(),
    mips: z.union([count, z.literal('full')]).optional(),
    lifetime: lifetimeSchema,
    budget: z.enum(['cache', 'work']).optional(),
    stages: z.array(name).min(1).readonly().optional(),
    depthChain: z
      .strictObject({
        stages: z.array(name).min(1).readonly(),
        initial: z.number().min(0).max(1),
      })
      .readonly()
      .optional(),
    meaning: z.string().optional(),
    channels: channels.optional(),
  })
  .readonly()
export const bufferSchema = z
  .strictObject({
    kind: z.literal('buffer'),
    id,
    description: z.string().optional(),
    struct: name,
    fields: z
      .array(z.strictObject({ name, type: valueTypeSchema }).readonly())
      .min(1)
      .readonly(),
    count: z.union([count, inputSchema]),
    lifetime: lifetimeSchema,
    budget: z.enum(['cache', 'work']).optional(),
    usage: list(z.enum(['vertex', 'index', 'indirect', 'storage'])).optional(),
    meaning: z.string().optional(),
    channels: channels.optional(),
  })
  .readonly()
export const resourceSchema = z.discriminatedUnion('kind', [textureSchema, bufferSchema])

export const readSchema = z
  .strictObject({
    resource: id,
    as: name,
    stage: name.optional(),
    previous: count.optional(),
    mip: index.optional(),
    layer: index.optional(),
    optional: z.literal(true).optional(),
    blend: z.literal(true).optional(),
    compare: z.literal(true).optional(),
  })
  .readonly()
export const writeSchema = z
  .strictObject({
    resource: id,
    as: name,
    stage: name.optional(),
    mode: z.enum(['replace', 'modify']).optional(),
    blend: z.enum(['add', 'over', 'premultiplied', 'multiply', 'min', 'max']).optional(),
    commutes: z.literal(true).optional(),
    mip: index.optional(),
    layer: index.optional(),
    clear: valueSchema.optional(),
  })
  .readonly()
const comparison = z.enum(['greater', 'greater-equal', 'less', 'less-equal'])
export const samplerSchema = z
  .strictObject({
    filter: z.enum(['nearest', 'linear']).optional(),
    mip: z.enum(['nearest', 'linear']).optional(),
    address: z.enum(['clamp', 'repeat', 'mirror']).optional(),
    anisotropy: z.int().min(1).max(16).optional(),
    compare: comparison.optional(),
  })
  .readonly()
const samplers = record(samplerSchema)

export const capabilitySchema = z.enum([
  'compute',
  'storageWrite',
  'indirect',
  'timestamps',
  'reversedDepth',
  'floatFilter',
  'floatBlend',
  'shaderF16',
  'subgroups',
  'multiDraw',
])
export const moduleSchema = z
  .strictObject({
    kind: z.literal('module'),
    id,
    description: z.string(),
    code: z.string(),
    uses: list(id).optional(),
    reads: list(readSchema).optional(),
    uniforms: uniforms.optional(),
    samplers: samplers.optional(),
    needs: list(capabilitySchema).optional(),
    fills: id.optional(),
    field: fieldRecordSchema.optional(),
    fieldMeaning: fieldMeaning.optional(),
  })
  .readonly()
export const slotSchema = z
  .strictObject({
    kind: z.literal('slot'),
    fieldMeaning: fieldMeaning.optional(),
    id,
    description: z.string(),
    signature: z.string().regex(/^\s*fn\s+[A-Za-z_]\w*\s*\(/),
    fallback: z.string(),
    uses: list(id).optional(),
    unit: z.string().optional(),
    space: z.enum(['world', 'world-xz', 'view', 'screen', 'none']).optional(),
  })
  .readonly()
export const programSchema = z.strictObject({ uses: list(id).optional(), code: z.string() }).readonly()

export const updateSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('everyFrame') }).readonly(),
  z.strictObject({ kind: z.literal('frequency'), hertz: z.number().positive().max(1000) }).readonly(),
  z.strictObject({ kind: z.literal('onChange'), inputs: z.array(id).min(1).readonly() }).readonly(),
  z.strictObject({ kind: z.literal('onDemand') }).readonly(),
  z.strictObject({ kind: z.literal('once') }).readonly(),
])
export const cycleSchema = z
  .strictObject({
    kind: z.literal('cycle'),
    id,
    update: updateSchema,
    parts: z.int().min(1).max(1024).optional(),
    interpolate: z.literal(true).optional(),
  })
  .readonly()

const passBase = {
  evaluation: evaluationSchema.optional(),
  kind: z.literal('pass'),
  id,
  description: z.string().optional(),
  reads: list(readSchema).optional(),
  writes: list(writeSchema).optional(),
  uniforms: uniforms.optional(),
  samplers: samplers.optional(),
  cycle: id.optional(),
  effect: z.literal(true).optional(),
  needs: list(capabilitySchema).optional(),
  when: inputSchema.optional(),
}
export const drawSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('fullscreen') }).readonly(),
  z
    .strictObject({ kind: z.literal('vertices'), count: amount, instances: amount.optional() })
    .readonly(),
  z
    .strictObject({
      kind: z.literal('indexed'),
      count: amount,
      first: amount.optional(),
      instances: amount.optional(),
    })
    .readonly(),
  z
    .strictObject({ kind: z.literal('indirect'), args: id, first: amount.optional(), count: amount })
    .readonly(),
  z.strictObject({ kind: z.literal('indirectVertices'), args: id, count: amount }).readonly(),
])
export const passSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...passBase, type: z.literal('image'), program: programSchema }).readonly(),
  z
    .strictObject({
      ...passBase,
      type: z.literal('compute'),
      program: programSchema,
      workgroups: z.union([
        z.tuple([amount, amount, amount]).readonly(),
        z.strictObject({ indirect: id, offset: index.optional() }).readonly(),
        z.strictObject({ cover: id, size: z.tuple([count, count, count]).readonly() }).readonly(),
      ]),
    })
    .readonly(),
  z
    .strictObject({
      ...passBase,
      type: z.literal('raster'),
      program: programSchema,
      materials: id.optional(),
      vertices: list(
        z
          .strictObject({
            buffer: id,
            step: z.enum(['vertex', 'instance']).optional(),
            attributes: list(z.strictObject({ location: index, field: name }).readonly()),
          })
          .readonly(),
      ).optional(),
      indices: id.optional(),
      draw: drawSchema,
      depth: z
        .strictObject({
          resource: id,
          stage: name.optional(),
          layer: index.optional(),
          write: z.boolean().optional(),
          compare: z
            .enum(['greater', 'greater-equal', 'less', 'less-equal', 'equal', 'always'])
            .optional(),
          clear: z.number().min(0).max(1).optional(),
          bias: z.strictObject({ constant: z.number(), slope: z.number() }).readonly().optional(),
        })
        .readonly()
        .optional(),
      cull: z.enum(['back', 'front', 'none']).optional(),
      viewport: z.union([z.tuple([index, index, index, index]).readonly(), inputSchema]).optional(),
      topology: z.enum(['triangles', 'triangle-strip', 'lines', 'points']).optional(),
    })
    .readonly(),
  z.strictObject({ ...passBase, type: z.literal('host'), operation: id }).readonly(),
  z.strictObject({ ...passBase, type: z.literal('copy'), from: id, to: id }).readonly(),
  z.strictObject({ ...passBase, type: z.literal('readback'), from: id, to: id }).readonly(),
  z.strictObject({ ...passBase, type: z.literal('present'), from: id }).readonly(),
])

export const parameterSchema = z
  .strictObject({
    type: z.enum(['number', 'integer', 'boolean', 'choice', 'color', 'vector', 'text']),
    description: z.string(),
    minimum: z.number().optional(),
    maximum: z.number().optional(),
    choices: list(z.union([z.string(), z.number()])).optional(),
    unit: z.string().optional(),
    value: z.union([z.number(), z.string(), z.boolean(), list(z.number())]),
  })
  .readonly()
  .superRefine((item, context) => {
    const problem = violation(item, item.value)
    if (problem) context.addIssue({ code: 'custom', path: ['value'], message: `The value ${problem}` })
  })
export const debugViewSchema = z
  .strictObject({
    id,
    description: z.string(),
    resource: id,
    stage: name.optional(),
    mip: index.optional(),
    layer: index.optional(),
    show: z.string().min(1),
    uses: list(id).optional(),
  })
  .readonly()
export const leverSchema = z
  .strictObject({
    id,
    description: z.string(),
    controls: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('uniform'), pass: id, name }).readonly(),
      z.strictObject({ kind: z.literal('scale'), resources: z.array(id).min(1).readonly() }).readonly(),
      z.strictObject({ kind: z.literal('rate'), cycle: id }).readonly(),
    ]),
    levels: z.array(z.number()).min(1).readonly(),
    initial: z.number(),
  })
  .readonly()
export const implementationSchema = z
  .strictObject({
    id,
    route: z.enum(['tiles', 'direct', 'cache', 'hardware']).optional(),
    needs: list(capabilitySchema).optional(),
    resources: list(resourceSchema).optional(),
    passes: list(passSchema).optional(),
    modules: list(moduleSchema).optional(),
    slots: list(slotSchema).optional(),
    cycles: list(cycleSchema).optional(),
    views: list(debugViewSchema).optional(),
    levers: list(leverSchema).optional(),
  })
  .readonly()
export const editSchema = z
  .strictObject({ action: z.enum(['add', 'override', 'remove']), id, from: z.string() })
  .readonly()
export const featureSchema = z
  .strictObject({
    kind: z.literal('feature'),
    id,
    version: count,
    category: z.string().min(1),
    description: z.string(),
    parameters: record(parameterSchema),
    commonNeeds: list(capabilitySchema).optional(),
    implementations: z.array(implementationSchema).min(1).readonly(),
    edits: list(editSchema).optional(),
  })
  .readonly()
export const materialSchema = z
  .strictObject({
    kind: z.literal('material'),
    graph: surfaceGraphSchema.optional(),
    id,
    description: z.string().optional(),
    sets: z.array(id).min(1).readonly(),
    modules: list(moduleSchema),
    surface: id,
    doubleSided: z.boolean().optional(),
  })
  .readonly()
export const orderSchema = z
  .strictObject({ kind: z.literal('order'), passes: z.array(id).min(2).readonly() })
  .readonly()
export const documentSchema = z
  .strictObject({
    kind: z.literal('rendering'),
    version: z.literal(1),
    id,
    features: list(featureSchema),
    materials: list(materialSchema),
    orders: list(orderSchema).optional(),
    edits: list(editSchema).optional(),
  })
  .readonly()
export const capabilitiesSchema = z
  .strictObject({
    backend: z.string(),
    supports: list(capabilitySchema),
    limits: z
      .strictObject({
        textureSize: count,
        textureSize3d: count,
        textureLayers: count,
        sampledTextures: count,
        samplers: count,
        storageBuffers: index,
        storageTextures: index,
        uniformBytes: count,
        storageBytes: index,
        colorAttachments: count,
        colorBytes: count,
      })
      .readonly(),
    formats: z
      .partialRecord(
        formatSchema,
        z
          .strictObject({
            render: z.boolean(),
            blend: z.boolean(),
            filter: z.boolean(),
            store: z.boolean(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly()

// A schema that drifts from its type fails to compile here. Mutual assignability would miss
// an optional field that only one side has, so both sides are flattened and compared.
// FieldRecord is derived from the schema itself. Its recursive JSON values have no finite flattening.
type Flat<T> = T extends FieldRecord ? T : T extends object ? { [K in keyof T]: Flat<T[K]> } : T
type Equal<A, B> =
  (<T>() => T extends Flat<A> ? 1 : 2) extends <T>() => T extends Flat<B> ? 1 : 2 ? true : false
const equal = <A, S extends z.ZodType>(_: Equal<A, z.output<S>> & Equal<A, z.input<S>>) => undefined
equal<ir.Resource, typeof resourceSchema>(true)
equal<ir.Module, typeof moduleSchema>(true)
equal<ir.Slot, typeof slotSchema>(true)
equal<ir.Cycle, typeof cycleSchema>(true)
equal<ir.Pass, typeof passSchema>(true)
equal<ir.Implementation, typeof implementationSchema>(true)
equal<ir.Feature, typeof featureSchema>(true)
equal<ir.Material, typeof materialSchema>(true)
equal<ir.Document, typeof documentSchema>(true)
equal<ir.Capabilities, typeof capabilitiesSchema>(true)
