import { z } from 'zod'
import { regionSchema } from './profile.js'

const name = z.string().min(1)
const nat = z.int().nonnegative()
const state = z.enum(['ok', 'partial', 'need', 'undefined'])
const positive = z.number().positive()
const stamp = z.strictObject({
  owner: name,
  scope: name,
  clock: name,
  generation: nat,
  revision: nat,
  originRevision: nat,
  at: nat,
  commit: name,
  content: name,
  lineage: name.optional(),
})
const channel = z.strictObject({
  quantity: name,
  role: name,
  unit: name,
  datum: name,
  encoding: name,
  precision: z.enum(['f32', 'f64']),
  evidence: z.enum(['derived', 'measured', 'estimated']),
})
const context = z.strictObject({
  frame: name,
  axes: z.tuple([name, name]).refine(([a, b]) => a !== b),
  axisUnit: name,
  measure: name,
  step: z.tuple([positive, positive]),
  shape: z.tuple([z.int().positive(), z.int().positive()]),
  origin: z.tuple([z.number(), z.number()]),
  sample: z.enum(['node', 'center']),
  boundary: z.enum(['valid', 'repeat', 'clamp']),
})
const feature = z.strictObject({
  state,
  unit: name,
  role: name,
  n: nat,
  region: regionSchema,
  scale: z.tuple([positive, positive]),
  reason: name.optional(),
  mass: z.number().nonnegative().optional(),
  value: z.number().optional(),
  missing: nat.optional(),
  excluded: nat.optional(),
  counts: z.array(nat).optional(),
  means: z.array(z.number()).optional(),
  cutM: z.array(z.number()).optional(),
  distribution: z.array(z.number()).optional(),
  details: z.json().optional(),
})
/** Detailed source contracts are kept per slot even if two slots share a grid. */
export const descriptorSchema = z.strictObject({
  schema: z.literal('spatial-descriptor'),
  version: z.literal(1),
  profile: name,
  input: name,
  context: z.record(name, z.strictObject({ stamp, channel, context })),
  features: z.record(name, feature),
  provenance: z.strictObject({
    version: z.literal(1),
    backend: z.literal('cpu'),
    precision: z.literal('f64'),
  }),
})
const number = z.number().nullable()
const difference = z.strictObject({
  feature: name,
  unit: name,
  channel: name,
  region: regionSchema,
  scale: z.tuple([positive, positive]),
  state,
  reference: number,
  candidate: number,
  delta: number,
  relative: number,
  distance: number,
  excess: number,
  change: number,
  previousDistance: number,
  evidence: z.array(name),
  residual: z.array(z.number()).optional(),
  reason: name.optional(),
})
export const comparisonSchema = z.strictObject({
  schema: z.literal('spatial-comparison'),
  version: z.literal(1),
  key: name,
  reference: name,
  profile: name,
  rule: name,
  rows: z.array(difference).refine((rows) => new Set(rows.map((r) => r.feature)).size === rows.length),
})
export const recordSchema = z.discriminatedUnion('schema', [descriptorSchema, comparisonSchema])
