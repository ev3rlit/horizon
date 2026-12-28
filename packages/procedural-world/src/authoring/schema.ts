import { z } from 'zod'
import {
  EngineFault,
  issue,
  type ErrorContext,
  type ErrorPhase,
  type Result,
  type SourcePath,
} from 'everlight-engine/result'
import { projectDigest } from 'everlight-engine/authoring'

export type Node = { id: string; op: string; read: Record<string, string>; args: Record<string, any> }
export type Recipe = {
  kind: 'procedural-world'
  version: 1
  id: string
  seed: number
  space: { id: string; unit: 'm'; up: '+Y' }
  assets: Record<string, { type: 'model-project'; path: string; digest: string }>
  nodes: Node[]
  emit: string
}
export const limits = Object.freeze({
  rootBytes: 1 << 20,
  totalBytes: 12 << 20,
  packageBytes: 24 << 20,
  files: 32,
  pathBytes: 512,
  nodes: 256,
  depth: 32,
  edges: 1024,
  terrainSamples: 1025,
  baseSamples: 2049,
  detailSamples: 241,
  passes: 4,
  iterations: 32,
  anchors: 256,
  sections: 65536,
  profilePoints: 64,
  sites: 1024,
  candidates: 262144,
  visits: 8388608,
  buildings: 16,
  modules: 512,
  vertices: 262144,
  triangles: 524288,
  cpuBytes: 1024 * 1024 * 1024,
  deviceBytes: 512 * 1024 * 1024,
})
export type Limits = { [K in keyof typeof limits]: number }
export function reject(
  code: string,
  path: SourcePath = [],
  context: ErrorContext = {},
  phase: ErrorPhase = 'validation',
  cause?: ReturnType<typeof issue>,
): never {
  throw new EngineFault(
    issue('pw.' + code, {
      phase,
      kind: code === 'cancelled' ? 'cancelled' : 'rejection',
      path,
      context,
      ...(cause ? { cause } : {}),
    }),
  )
}
export function take<T>(result: Result<T>): T {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
export function budget(
  policy: Limits,
  key: keyof Limits,
  count: number,
  path: SourcePath = [],
  phase: ErrorPhase = 'validation',
) {
  if (!Number.isSafeInteger(count) || count < 0 || count > policy[key])
    reject(
      'budget',
      path,
      { budget: key, limit: policy[key], actual: Number.isSafeInteger(count) ? count : 'overflow' },
      phase,
    )
}
export function policy(overrides: Partial<Limits>): Limits {
  for (const [key, value] of Object.entries(overrides)) {
    if (!Object.hasOwn(limits, key)) reject('budget', [key])
    budget(limits, key as keyof Limits, value, [key])
  }
  return Object.freeze({ ...limits, ...overrides })
}
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) deepFreeze(item)
    Object.freeze(value)
  }
  return value
}
const encoder = new TextEncoder()
export function size(text: string) {
  return encoder.encode(text).length
}
export function compare(a: string, b: string) {
  const x = encoder.encode(a),
    y = encoder.encode(b)
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i]
  return x.length - y.length
}
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value !== null && typeof value === 'object') {
    const x = value as Record<string, unknown>
    return (
      '{' +
      Object.keys(x)
        .sort(compare)
        .map((k) => JSON.stringify(k) + ':' + canonical(x[k]))
        .join(',') +
      '}'
    )
  }
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    Number.isFinite(value)
  )
    return JSON.stringify(value)
  return reject('schema')
}
export const digest = (value: unknown) => projectDigest(canonical(value))
export const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
export const hash = z.string().regex(/^sha256:[a-f0-9]{64}$/)
const positive = z.number().positive()
const xz = z.tuple([z.number(), z.number()])
const xyz = z.tuple([z.number(), z.number(), z.number()])
const record = z.strictObject
const integer = z.int().positive()
const anchor = record({ id, xyz, offsetM: z.number().optional() })
const building = record({
  id,
  minXZ: xz,
  sizeXZ: z.tuple([positive, positive]),
  heightM: positive,
  bayM: positive,
  entry: z.literal('west'),
})
const override = record({ key: z.tuple([id, id, id, id]), finish: id })
export const recipeSchema = record({
  kind: z.literal('procedural-world'),
  version: z.literal(1),
  id,
  seed: z.int().min(0).max(0x7fffffff),
  space: record({ id, unit: z.literal('m'), up: z.literal('+Y') }),
  assets: z.record(id, record({ type: z.literal('model-project'), path: z.string(), digest: hash })),
  nodes: z
    .array(record({ id, op: z.string(), read: z.record(id, id), args: z.record(id, z.unknown()) }))
    .min(1),
  emit: id,
})
type Definition = {
  read: Record<string, string>
  out: string
  scope: 'point' | 'halo' | 'prefix' | 'watershed' | 'competition' | 'whole'
  args: z.ZodType
  algorithm: string
  seeded?: boolean
}
export const operations: Readonly<Record<string, Definition>> = Object.freeze({
  'relief@1': {
    read: {},
    out: 'Relief',
    scope: 'whole',
    algorithm: 'ridge/layers@1',
    seeded: true,
    args: record({
      centerXZ: xz,
      spanM: positive,
      layersM: z.array(z.number()).min(1),
      ridgeM: z.number(),
      mesaXZ: xz,
      farRidgeXZ: xz,
      outletXZ: xz,
    }),
  },
  'erode@1': {
    read: { relief: 'Relief' },
    out: 'Land',
    scope: 'watershed',
    algorithm: 'stream/slide12/water24/drain@1',
    args: record({ cells: z.array(integer).min(1), steps: z.array(integer).min(1) }),
  },
  'align@1': {
    read: { land: 'Land' },
    out: 'Road',
    scope: 'prefix',
    algorithm: 'chordHermite/bank12/marks12@1',
    args: record({
      anchors: z.array(anchor).min(2),
      laneM: positive,
      shoulderM: positive,
      crown: z.number().nonnegative(),
      access: record({ at: id, to: xyz, widthM: positive }),
      culvertAt: id,
      reserve: record({ from: id, towardXZ: xz, halfAngleDeg: positive.lt(90) }),
    }),
  },
  'parcel@1': {
    read: { land: 'Land', road: 'Road' },
    out: 'Parcel',
    scope: 'point',
    algorithm: 'setback/court@1',
    args: record({
      minXZ: xz,
      maxXZ: xz,
      padY: z.number(),
      setbackM: z.number().nonnegative(),
      court: record({ centerXZ: xz, radiusM: positive }),
    }),
  },
  'grade@1': {
    read: { land: 'Land', road: 'Road', parcel: 'Parcel' },
    out: 'Ground',
    scope: 'watershed',
    algorithm: 'slope/culvert@1',
    args: record({
      cutRun: positive,
      fillRun: positive,
      tieLimitM: positive,
      culvertDiameterM: positive,
    }),
  },
  'build@1': {
    read: { parcel: 'Parcel', ground: 'Ground' },
    out: 'Buildings',
    scope: 'point',
    algorithm: 'west/bays@1',
    args: record({ buildings: z.array(building), overrides: z.array(override) }),
  },
  'distribute@1': {
    read: { ground: 'Ground', parcel: 'Parcel', road: 'Road' },
    out: 'Sites',
    scope: 'competition',
    algorithm: 'eligible/jitter@1',
    seeded: true,
    args: record({ spacingM: positive, families: z.array(id) }),
  },
  'tiles@1': {
    read: { ground: 'Ground', buildings: 'Buildings', sites: 'Sites' },
    out: 'Landscape',
    scope: 'halo',
    algorithm: 'ground/transition@1',
    args: record({
      sizeM: positive,
      baseStepM: positive,
      detailStepM: positive,
      cells: integer,
      edgeCells: integer,
      protectedM: positive,
    }),
  },
  'rig@1': {
    read: {},
    out: 'Rig',
    scope: 'point',
    algorithm: 'model/v5/axle@1',
    args: record({ asset: id, binding: z.literal('talus-v5@1'), values: z.record(id, z.number()) }),
  },
  'daylight@1': {
    read: {},
    out: 'Sky',
    scope: 'whole',
    algorithm: 'day/sunset@1',
    args: record({ preset: z.enum(['day', 'sunset']) }),
  },
  'drive@1': {
    read: { terrain: 'Landscape', vehicle: 'Rig', sky: 'Sky' },
    out: 'Drive',
    scope: 'whole',
    algorithm: '120Hz/ackermann@1',
    args: record({
      spawn: record({ edge: z.tuple([id, id]), sM: z.number().nonnegative(), tM: z.number() }),
      initialMps: z.number().min(-6).max(25),
    }),
  },
})
export const versions = Object.freeze(
  Object.fromEntries(
    Object.entries(operations).map(([op, { args, ...contract }]) => [
      op,
      digest({ op, ...contract, args: z.toJSONSchema(args) }),
    ]),
  ),
)
export function parse<S extends z.ZodType>(schema: S, raw: unknown, path: SourcePath = []): z.output<S> {
  const result = schema.safeParse(raw)
  if (!result.success) {
    const issue = result.error.issues[0]
    const at = [...path, ...issue.path.map((x) => (typeof x === 'symbol' ? x.toString() : x))]
    if (issue.code === 'unrecognized_keys') at.push(issue.keys[0])
    const code =
      at[0] === 'version'
        ? 'version'
        : at[0] === 'space'
          ? at[1] === 'unit'
            ? 'unit'
            : 'space'
          : 'schema'
    reject(
      code,
      at,
      { reason: issue.message },
      code === 'space' || code === 'unit' ? 'compile' : 'validation',
    )
  }
  return result.data
}
