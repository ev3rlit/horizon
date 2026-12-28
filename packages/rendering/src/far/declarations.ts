import { farRaster } from './raster'
import { z } from 'zod'
import { defineCall } from '../engine'
import { override, remove, implementation } from '../ir/compose'
import { defineFeature, parameter } from '../ir/feature'
import { idSchema } from '../ir/schema'
import { fail } from '../ir/fault'
import type { Feature } from '../ir/types'
import type { Roles, Makers } from './types'

const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,47}$/)
const delta = z.number().min(0).max(1),
  positive = z.number().positive()
export const schemas = {
  frame: z
    .strictObject({
      cellM: z
        .int()
        .min(1)
        .max(4096)
        .refine((n) => (n & (n - 1)) === 0),
      maxLeaf: z.int().min(1).max(4096),
      history: z.enum(['off', 'local']),
      transition: z.enum(['step', 'dither', 'stochastic']),
      frames: z.int().min(0).max(64),
      samples: id,
    })
    .refine((x) => (x.transition === 'step' ? x.frames === 0 : x.frames >= 2), { path: ['frames'] }),
  sampling: z
    .strictObject({
      id,
      seed: z.uint32(),
      spatial: z.enum(['grid', 'white', 'blue']),
      temporal: z.enum(['fixed', 'stbn']),
      sequence: idSchema,
    })
    .refine(
      (x) =>
        x.spatial === 'blue'
          ? !x.sequence.startsWith('builtin.')
          : x.temporal === 'fixed' && x.sequence === 'builtin.' + x.spatial,
      { path: ['sequence'] },
    ),
  coverage: z.discriminatedUnion('mode', [
    z.strictObject({ id, mode: z.literal('opaque') }),
    z.strictObject({ id, mode: z.literal('cutout'), mip: z.literal('threshold') }),
    z.strictObject({ id, mode: z.enum(['hashed', 'stochastic']), mip: z.literal('area'), samples: id }),
  ]),
  appearance: z.strictObject({
    id,
    material: idSchema,
    normals: z.enum(['length', 'slopeMoments']),
    micro: z.enum(['normal', 'displaced']),
    samples: id,
    lighting: z.enum(['all', 'importance']),
    glints: z.boolean(),
  }),
  group: z.strictObject({
    id,
    source: idSchema,
    appearance: id,
    coverage: id,
    proxy: z.boolean(),
    protect: z.enum(['none', 'silhouette', 'individual']),
    errorPx: positive,
    maxCoverDelta: delta,
    maxLightDelta: delta,
  }),
  voxel: z.strictObject({ id, group: id, brick: z.literal([8, 16]), directions: z.literal([16, 64]) }),
  impostor: z.strictObject({
    id,
    group: id,
    texels: z.literal([64, 128, 256]),
    layers: z.literal([1, 2]),
  }),
  clipmap: z.strictObject({
    id,
    source: idSchema,
    appearance: id,
    stepM: positive,
    levels: z.int().min(1).max(24),
    quads: z.literal([128, 256, 512]),
    errorPx: positive,
  }),
} satisfies { [K in keyof Roles]: z.ZodType<Roles[K]> }
export type Role = keyof Roles
const names = Object.keys(schemas) as Role[]
export function farId(role: Role, token?: string) {
  return 'far.' + role + (token === undefined ? '' : '.' + token)
}
function make<K extends Role>(role: K) {
  return (data: Readonly<Roles[K]>) => {
    const result = schemas[role].safeParse(data)
    if (!result.success)
      fail(
        'farOptions',
        ['far', role, ...result.error.issues[0].path.map(String)],
        result.error.issues[0].message,
        {},
        'validation',
      )
    const value = result.data
    const key = farId(role, 'id' in value ? value.id : undefined)
    const parameters = Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => k !== 'id')
        .map(([k, v]) => {
          const desc = key + '.' + k
          return [
            k,
            typeof v === 'number'
              ? k === 'errorPx' || k === 'stepM' || (k.startsWith('max') && k !== 'maxLeaf')
                ? parameter.number(v, desc)
                : parameter.integer(v, desc)
              : typeof v === 'boolean'
                ? parameter.boolean(v, desc)
                : parameter.text(v, desc),
          ]
        }),
    )
    return defineFeature({
      id: key,
      category: 'far',
      version: 1,
      description: 'Distant world ' + role,
      parameters,
      build: () =>
        role === 'frame' ? [farRaster(true), farRaster(false)] : implementation('policy', {}),
    })()
  }
}
export const farFrame = make('frame'),
  farSampling = make('sampling'),
  farCoverage = make('coverage'),
  farAppearance = make('appearance'),
  farGroup = make('group'),
  farVoxel = make('voxel'),
  farImpostor = make('impostor'),
  farClipmap = make('clipmap')
export const far: Makers = Object.freeze({
  frame: farFrame,
  sampling: farSampling,
  coverage: farCoverage,
  appearance: farAppearance,
  group: farGroup,
  voxel: farVoxel,
  impostor: farImpostor,
  clipmap: farClipmap,
})
function entries<K extends Role>(role: K) {
  const schema: z.ZodType<Roles[K]> = schemas[role] as unknown as z.ZodType<Roles[K]>
  const expand = (data: Roles[K]): Feature => far[role](data)
  return {
    ['far.' + role + '@1']: defineCall(schema, expand),
    ['far.replace.' + role + '@1']: defineCall(schema, (d) => override(expand(d))),
  }
}
const removal = z.union([
  z.strictObject({ role: z.literal('frame') }),
  z.strictObject({
    role: z.enum(['sampling', 'coverage', 'appearance', 'group', 'voxel', 'impostor', 'clipmap']),
    id,
  }),
])
export const farCalls = Object.freeze({
  ...Object.fromEntries(names.flatMap((k) => Object.entries(entries(k)))),
  'far.remove@1': defineCall(removal, (x) =>
    remove(farId(x.role, 'id' in x ? x.id : undefined), 'feature'),
  ),
})
export function farOptions<K extends Role>(feature: Feature, role: K): Roles[K] {
  const path = ['features', feature.id]
  const [, kind, token, extra] = feature.id.split('.')
  const values = Object.fromEntries(Object.entries(feature.parameters).map(([key, p]) => [key, p.value]))
  if (
    kind !== role ||
    feature.category !== 'far' ||
    feature.version !== 1 ||
    extra !== undefined ||
    !Object.hasOwn(schemas, role) ||
    Object.hasOwn(values, 'id')
  )
    fail('farRole', path, 'Invalid role, category, version or identifier.', { feature: feature.id })
  const parsed = schemas[role].safeParse(token === undefined ? values : { ...values, id: token })
  if (!parsed.success)
    fail(
      'farOptions',
      [...path, ...parsed.error.issues[0].path.map(String)],
      parsed.error.issues[0].message,
      { feature: feature.id },
    )
  return parsed.data as Roles[K]
}
