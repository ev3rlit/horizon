import { z } from 'zod'
import { lastSimulationTick, maxDurationSeconds } from '../chrono/ticks.js'
import { id, qualifiedId } from '../identifier.js'
import { EngineFault, issue, type ErrorContext, type SourcePath } from '../result.js'
import type { Group } from './types.js'

const key = qualifiedId(0)
// Registry keys may include a library namespace and explicit version.
const registration = z.string().min(1)
const names = <S extends z.ZodType>(item: S) => z.record(key, item)
const ref = z.strictObject({ child: id.optional(), port: key })
const read = z.strictObject({
  from: ref,
  map: key.optional(),
  initial: key.optional(),
  mode: z.enum(['hold', 'same', 'before', 'windowOf']),
})
const unit = z.strictObject({
  kind: z.literal('unit'),
  id,
  clock: key,
  work: registration,
  reads: names(read),
  when: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('frequency'),
      count: z.int().min(1).max(86400000),
      window: z.number().min(0.001).max(maxDurationSeconds).brand<'Seconds'>(),
    }),
    z.strictObject({ kind: z.enum(['event', 'change']), from: ref }),
    z.strictObject({ kind: z.literal('request'), channel: key }),
  ]),
})
const group: z.ZodType<Group> = z.lazy(
  () =>
    z.strictObject({
      kind: z.literal('group'),
      id,
      pause: z.enum(['inherit', 'independent']),
      inputs: names(ref),
      outputs: names(ref),
      children: z.array(z.union([unit, group])),
    }) as z.ZodType<Group>,
)
export const documentSchema = z.strictObject({
  version: z.literal(1),
  root: group,
  sources: names(z.strictObject({ clock: key, contract: registration })),
  maps: names(z.strictObject({ from: key, to: key })),
})
export const registrySchema = z.strictObject({
  contracts: z.record(registration, z.enum(['event', 'value'])),
  work: z.record(
    registration,
    z.strictObject({
      executor: registration,
      inputs: names(registration),
      outputs: names(registration),
      writes: z.array(key),
      effects: z.array(key),
    }),
  ),
})
const natural = z.int().nonnegative()
export const scopeSchema = z.strictObject({ id: z.string().min(1), generation: natural })
const path = z.array(z.string().min(1)).min(1)
export const stampSchema = z.strictObject({
  scope: scopeSchema,
  source: path,
  clock: key,
  at: natural,
  revision: natural,
})
export const sourcesSchema = names(z.strictObject({ scope: scopeSchema, source: path }))
export const initialSchema = names(stampSchema)
export const requestSchema = z.strictObject({
  scope: scopeSchema,
  clock: key,
  seq: natural,
  through: natural.max(lastSimulationTick),
  inputs: z.array(stampSchema),
  cuts: names(z.strictObject({ scope: scopeSchema, through: natural, revision: natural })),
  channel: key.optional(),
  maxTurns: natural.optional(),
})

export function invalid(code: string, path: SourcePath = [], context: ErrorContext = {}): never {
  throw new EngineFault(issue(code, { kind: 'rejection', phase: 'compile', path, context }))
}
export function reject(code: string, path: SourcePath = [], context: ErrorContext = {}): never {
  throw new EngineFault(issue('execution.' + code, { kind: 'rejection', path, context }))
}
export function get<T>(table: Readonly<Record<string, T>>, name: string): T | undefined {
  return Object.hasOwn(table, name) ? table[name] : undefined
}
