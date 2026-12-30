import { z } from 'zod'
import { id } from '../identifier.js'
import { EngineFault, issue, type EngineIssue, type Result, type SourcePath } from '../result.js'
import type { WorldRuntime, WorldHandle, WorldOutput, WorldStatus } from './runtime.js'
import type { WorldPool } from './pool.js'
import type { LinkedProject } from './definition.js'
import type { IR } from '../declaration/compiler.js'
import type { Request } from '../declaration/schema.js'
import type { dispatch } from '../declaration/tools.js'

/** Only inert data crosses the driver boundary. */
export type WorldData =
  null | boolean | number | string | readonly WorldData[] | { readonly [key: string]: WorldData }
export const worldDriverSchema = z.strictObject({ id, version: z.int().positive() })
type DriverKey = Readonly<z.output<typeof worldDriverSchema>>
type Tail<T> = T extends [unknown, ...infer Rest] ? Rest : never
type DriverView = {
  readonly world: WorldHandle
  readonly read: (...args: Tail<Parameters<WorldRuntime['read']>>) => ReturnType<WorldRuntime['read']>
}
/** Compute the next inbox and private state from an immutable observation. */
export type WorldDriver = DriverKey & {
  step(arg: DriverView & { previous: WorldData; input: WorldData; tick: number }): {
    posts: readonly Tail<Parameters<WorldRuntime['post']>>[]
    state: WorldData
    records?: readonly WorldData[]
  }
  project(arg: DriverView & { name: string; state: WorldData }): WorldData
}
const registry = new Map<string, WorldDriver>()
export function fail(code: string, path: SourcePath = [], context: EngineIssue['context'] = {}): never {
  throw new EngineFault(issue('world.' + code, { path, kind: 'rejection', context }))
}
export function driverFor(key: DriverKey) {
  return registry.get(key.id + '/' + key.version) ?? fail('unsupported', ['driver'])
}
/** Register trusted code once in the host and each worker entry point. */
export function registerWorldDriver(driver: WorldDriver): void {
  const { id, version } = worldDriverSchema.parse({ id: driver.id, version: driver.version })
  const key = id + '/' + version
  if (registry.has(key)) fail('duplicate', ['driver'])
  if (typeof driver.step !== 'function' || typeof driver.project !== 'function')
    fail('unsupported', ['driver'])
  registry.set(key, Object.freeze({ id, version, step: driver.step, project: driver.project }))
}
/** Identify the physical linker and driver configuration in a measurement. */
export function worldBuild(
  project: Pick<LinkedProject, 'executionOptions'>,
  driver?: DriverKey,
): string {
  return JSON.stringify(['resident/1', project.executionOptions, driver?.id, driver?.version])
}
const address = z.strictObject({ id, generation: z.int().positive() })
export const worldDriveSchema = z.strictObject({
  targets: z.array(address),
  inputs: z.record(id, z.json()),
  projection: z.strictObject({ name: z.string().min(1), targets: z.array(address) }),
})
export type WorldDrive = Readonly<{
  targets: readonly WorldHandle[]
  inputs: Readonly<Record<string, WorldData>>
  projection: Readonly<{ name: string; targets: readonly WorldHandle[] }>
}>
type Driven = Readonly<{
  commit: number
  rows: readonly { world: WorldHandle; steps: number; status: WorldStatus }[]
  shown: readonly WorldData[]
  records: readonly WorldData[]
}>
const mib = 1024 ** 2
export const ceilings = {
  batchBytes: mib,
  pendingRequests: 64,
  pendingBytes: 8 * mib,
  maxChunkBytes: mib,
  requestBytes: 8 * mib,
  replyBytes: 8 * mib,
  installBytes: 16 * mib,
  checkpointBytes: 32 * mib,
  checkpointInterval: 64,
  journalBytes: 8 * mib,
  attemptsPerPacket: 4096,
  managedBytes: 256 * mib,
  timeoutMs: 30000,
}
export const worldLimitsSchema = z
  .strictObject(
    Object.fromEntries(
      Object.entries(ceilings).map(([key, value]) => [
        key,
        z
          .int()
          .min(key.startsWith('pending') ? 0 : 1)
          .max(value),
      ]),
    ) as unknown as Record<keyof typeof ceilings, z.ZodNumber>,
  )
  .partial()
export type WorldLimits = typeof ceilings
/** An independent, versioned image of a published boundary. */
export type WorldCheckpoint = Readonly<{ version: 1; data: Uint8Array }>
type Profile = Readonly<{
  version: 1
  reportId: string
  build: string
  environment: string
  planId: string
  declaration: IR
  groups: readonly (readonly string[])[]
  driver?: DriverKey
  observation: string
  workers: number
}>
type Mode = 'serial' | 'auto' | 'parallel'
/** A caller owns the pool. Sessions hold an exclusive lease until close. */
export type WorldSessionOptions = Readonly<{
  mode?: Mode
  pool?: WorldPool
  profile?: Profile
  deployment?: Readonly<{ environment: string; observation: string }>
  onPublished?: (batch: Readonly<{ commit: number; outputs: readonly WorldOutput[] }>) => void
  coLocate?: readonly (readonly string[])[]
  driver?: DriverKey
  limits?: Partial<WorldLimits>
  resume?: WorldCheckpoint
}>
export type WorldSelection = Readonly<{
  requested: Mode
  selected: 'serial' | 'resident'
  reason:
    | 'requested'
    | 'no-pool'
    | 'unsupported'
    | 'unmeasured'
    | 'profile-mismatch'
    | 'busy'
    | 'incompatible'
    | 'measured'
  sourcePath: SourcePath
  cause?: EngineIssue
  profileId?: string
  slots: number
  owners: readonly { world: WorldHandle; slot: number; ownerGeneration: number }[]
  lastPublished: number
  pending: number
  bytes: number
}>
export type Control = { signal?: AbortSignal }
export type Common = {
  /** Inspect the last published decision without contacting the owners. */
  execution(): WorldSelection
  /** Advance each unique target once using the registered driver. */
  drive(input: WorldDrive, control?: Control): Promise<Result<Driven>>
  /** Save a confirmed boundary, including driver and slot state. */
  checkpoint(): Promise<WorldCheckpoint>
  /** Reject queued commands, settle the active command and return the lease. */
  close(): Promise<void>
}
export type AsyncWorldSession = Common & {
  /** Validate and dispatch a declaration request in admission order. */
  dispatch(request: Request, control?: Control): Promise<ReturnType<typeof dispatch>>
}
export const methods = [
  'instantiate',
  'start',
  'post',
  'step',
  'advance',
  'pause',
  'resume',
  'stop',
  'setVisible',
  'inspect',
  'read',
  'list',
  'entity',
  'snapshot',
  'restore',
  'reset',
  'dispose',
  'connect',
  'disconnect',
  'connections',
  'scenes',
  'place',
  'unload',
  'readScene',
  'postScene',
  'inspectContext',
  'applyContext',
] as const
export type Method = (typeof methods)[number]
/** Asynchronous counterpart of the data-only WorldRuntime operations. */
export type AsyncWorldRuntime = Common & {
  [K in Method]: (...args: Parameters<WorldRuntime[K]>) => Promise<ReturnType<WorldRuntime[K]>>
}
