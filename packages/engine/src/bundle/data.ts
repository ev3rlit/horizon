import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { checkTree, freeze } from '../declarations.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import type { CompileOptions as Calculation } from '../operation/plan.js'
import type { CompileOptions as Game } from '../composition/algebra-core.js'

export type Ref = Readonly<{ module: string; name: string }>
export type Binding = Ref & { revision?: string; init?: 'ordered' | 'pure' | 'unknown' }
export type Sources = {
  revision?: string
  bindings?: Partial<Record<'algebra' | 'ports' | 'processors', Binding>>
}
export type OperationSource = Calculation & Sources & { from?: Binding }
export type GameSource = Game & Sources
export type Location = {
  part: string
  revision: string
  path: SourcePath
  document: SourcePath
  calls: SourcePath[]
}
export type Route = {
  emitter: string
  output: string
  receiver: string
  input: string
  delivery: 'host' | 'sameTick' | 'nextTick'
}
export type Observation = {
  part: string
  kind: 'read' | 'subscribe' | 'snapshot' | 'restore' | 'effect' | 'representation' | 'export'
  subject: string
  clock: string
}
export type Target = Readonly<{
  scope: { kind: 'fixed' } | { kind: 'finite'; alternatives: readonly Part[] } | { kind: 'open' }
  mode: 'selected' | 'full'
  strict: boolean
  platform: 'node' | 'browser' | 'worker'
  conditions: readonly string[]
  host?: Ref
  interface: 'public' | 'sealed'
  events: readonly { part: string; name: string }[]
  routes: readonly Route[]
  observations: readonly Observation[]
  revision?: string
}>
export type Provider = Readonly<{
  family: 'call' | 'port' | 'processor'
  id: string
  version: number
  group: string
  entry: Ref
  contract: string
  package: string
  release: string
  integrity: string
  conditions: readonly string[]
  init: 'pure' | 'ordered' | 'unknown'
}>
export type Catalog = Readonly<{ providers: readonly Provider[]; revision: string }>
export type Site = {
  family: 'call' | 'port' | 'direct' | 'processor'
  id: string
  version: number
  host: boolean
  at: Location
  phase: 'link' | 'open' | 'run' | 'replay' | 'host'
  binding: string
}
export type Edge = { from: string; to: string; reason: string; at: Location; order?: number }
export type Unit = Readonly<{
  id: string
  kind: 'operation' | 'game'
  revision: string
  source: unknown
  document: unknown
  options: Record<string, unknown>
  refs: Record<string, Binding>
  sites: Site[]
  edges: Edge[]
  uncertain: string[]
  dynamic: boolean
}>
export type Part = Readonly<{ units: readonly Unit[]; revision: string }>
export type Choice = { unit: Unit; providers: Provider[]; full: boolean }
export type Reason = {
  key: string
  part: string
  phase: string
  origin: Location
  witness: string[]
  parents: string[]
  provider?: Provider
  reason: string
}
export type Artifact = {
  path: string
  bytes: number
  gzip9: number
  hash: string
  initial: boolean
  imports: string[]
  inputs: Record<string, number>
}
export type ImportTrace = Record<string, { from: string; to: string; kind: string }[]>
export type Evidence = {
  trace?: ImportTrace
  resolved?: Record<string, string>
  fingerprint: string
  artifacts: Artifact[]
  external: string[]
  assets: string[]
  bindings: string[]
  executed: boolean
}
export type Report = Readonly<{
  version: 1
  status: 'pending' | 'verified' | 'failed'
  fingerprint: string
  digest: string
  target: Omit<Target, 'scope'> & { scope: string }
  roots: string[]
  edges: Edge[]
  kept: Reason[]
  removed: { key: string; entry: Ref; reason: string; absentInOutput: boolean | null }[]
  unknown: string[]
  artifacts: {
    trace?: ImportTrace
    files: Artifact[]
    external: string[]
    assets: string[]
    js: number | null
    gzip9: number | null
  }
}>
export type Plan = Readonly<{
  fingerprint: string
  variants: readonly { revision: string; choices: Choice[] }[]
  target: Target
  providers: Provider[]
  report: Report
}>
export type Entry = Readonly<{ name: string; contents: string }>
export function fail(code: string, path: SourcePath = [], context: Record<string, string> = {}): never {
  throw new EngineFault(
    issue('bundle.' + code, {
      path,
      context,
      phase: code === 'invalid' || code === 'conflict' ? 'validation' : 'compile',
      kind: code === 'mismatch' ? 'invariant' : 'failure',
    }),
  )
}
export function digest(text: string) {
  return 'sha256:' + bytesToHex(sha256(utf8ToBytes(text)))
}
/** Reuse encoded JSON when different keys identify the same sealed value.
 * Each result is still the digest of the complete, ordered record. */
export function digestWithSuffix(suffix: string) {
  const bytes = utf8ToBytes(suffix)
  return (prefix: string) =>
    'sha256:' + bytesToHex(sha256.create().update(utf8ToBytes(prefix)).update(bytes).digest())
}
// The source is checked before serialization. Keep property order and -0, including nested data.
export function literal(value: unknown): string {
  if (Object.is(value, -0)) return '-0'
  if (Array.isArray(value)) return '[' + value.map(literal).join(',') + ']'
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => JSON.stringify(k) + ':' + literal(v))
        .join(',') +
      '}'
    )
  return JSON.stringify(value)
}
export function fingerprint(value: unknown) {
  return digest(literal(value))
}
export function ref(value: Ref) {
  if (
    !value ||
    typeof value.name !== 'string' ||
    !/^[A-Za-z_$][\w$]*$/.test(value.name) ||
    typeof value.module !== 'string' ||
    !/^(?:\.\/|@[\w-][\w.-]*\/)?[\w-][\w.-]*(?:\/[\w-][\w.-]*)*$/.test(value.module)
  )
    fail('invalid', ['module'])
  return value
}
export const parts = new WeakSet<Part>()
export const plans = new WeakSet<Plan>()
export function part(units: Unit[]): Part {
  const item = freeze({ units, revision: fingerprint(units.map((u) => [u.id, u.revision])) })
  parts.add(item)
  return item
}
export function trusted<T extends object>(set: WeakSet<T>, item: T): T {
  if (!set.has(item)) fail('invalid', ['origin'])
  return item
}
export function copy<T>(value: T): T {
  checkTree(value)
  return structuredClone(value)
}
export const key = (p: Pick<Site, 'id' | 'version' | 'family'>) =>
  p.family === 'call' ? p.id + '@' + p.version : p.id
/** Compare provider registrations by contract, installed origin and resolution conditions. */
export const identity = (p: Provider) =>
  JSON.stringify([
    p.family,
    p.id,
    p.version,
    p.entry,
    p.integrity,
    p.conditions,
    p.contract,
    p.release,
    p.package,
    p.group,
    p.init,
  ])
export function signed(input: Omit<Report, 'digest'>): Report {
  const data = JSON.parse(JSON.stringify(input))
  return freeze({ ...data, digest: digest(JSON.stringify(data)) })
}
