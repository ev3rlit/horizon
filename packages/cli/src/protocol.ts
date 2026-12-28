import { z } from 'zod'
import {
  asIssue,
  EngineFault,
  issue,
  signalKeySchema,
  type Diagnostic,
  type EngineIssue,
  type Result,
  type SourcePath,
} from './core-command.js'
import type { Migrations, PluginRegistry, TrialPool } from './core.js'

export const text = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[^\x00-\x1f\x7f]+$/)
/** A dash means one complete stdin document only for an explicitly
 * marked argument. Descriptions may be translated without changing parsing. */
export const inputFile = (description: string, binaryWhen?: Readonly<Record<string, string>>) =>
  text.meta({
    description,
    'x-everlight-stdin': true,
    ...(binaryWhen && { 'x-everlight-binary-when': binaryWhen }),
  })
export const name = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
export const identifier = text.max(256)
// A component address can have 32 field tokens in addition to its owner
// and column. Request IDs and revisions never use this wider contract.
export const resourceId = identifier.or(signalKeySchema)
export const contextSchema = z.strictObject({
  project: text,
  mode: z.literal('headless'),
  session: name.optional(),
  expectedRevision: identifier.optional(),
})
export const commandSchema = z.strictObject({
  protocolVersion: z.literal('1'),
  requestId: identifier,
  verb: name,
  resource: z.strictObject({ kind: name, id: resourceId.optional() }),
  arguments: z.record(z.string(), z.json()),
  context: contextSchema,
})
export type Command = z.infer<typeof commandSchema>
export const pipelineSchema = z.strictObject({
  kind: z.literal('everlight.pipeline'),
  version: z.literal(1),
  steps: z.array(commandSchema).min(1).max(64),
})
export type Pipeline = z.infer<typeof pipelineSchema>
export type Response<T = unknown> = {
  protocolVersion: '1'
  requestId: string | null
  observed?: unknown
  locations?: readonly Diagnostic[]
} & Result<T>

/** Source ranges belong to this read only. They never enter EngineIssue, IR or snapshots. */
export class LocatedFailure extends EngineFault {
  constructor(
    error: EngineIssue,
    readonly locations?: readonly Diagnostic[],
  ) {
    super(error)
  }
}
export class ObservedFailure extends LocatedFailure {
  constructor(
    error: EngineIssue,
    readonly observed: unknown,
    locations?: readonly Diagnostic[],
  ) {
    super(error, locations)
  }
}
export type Permission = 'read' | 'filesystem' | 'execute' | 'preview' | 'edit' | 'workspace' | 'control'
/** Hosts compare a single file's revision before publishing its replacement. */
export type VersionedFiles<T, Revision = string> = {
  revision(content: T): Revision
  /** Verify the same path, size and version constraints without creating files. */
  check(file: string, expected: string | null, next: T): Promise<void>
  /** Recheck the evaluation owner under the file lock just before replacement. */
  commit(file: string, expected: string | null, next: T, guard?: () => void): Promise<void>
}
export type DocumentStamp = Readonly<{ file: string; identity: string; revision: string }>
export type Documents = VersionedFiles<string> & {
  /** Optional host capability for a guarded root edit with immutable dependencies. */
  snapshot?(file: string): Promise<DocumentStamp & { text: string }>
  commitFrom?(
    file: string,
    reads: readonly DocumentStamp[],
    next: string,
    guard: () => void,
  ): Promise<DocumentStamp>
}
export type BinaryFiles = VersionedFiles<Uint8Array<ArrayBuffer>, string | Promise<string>>
export const errorHandling = z.enum(['handled', 'unhandled'])
export const streamedEvent = z.strictObject({
  session: name,
  sequence: z.int().positive(),
  generation: z.int().positive(),
  event: z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]*$/),
  data: z.record(z.string(), z.json()),
  handling: errorHandling.optional(),
})
export type SessionEvent = z.output<typeof streamedEvent>
export type Subscription = { next(): Promise<void>; close(): void | Promise<void> }
export type ApiIndexSource = {
  raw?: string
  origin: 'project' | 'cli' | 'host'
  path?: string
  attempts: { origin: ApiIndexSource['origin']; code: string }[]
  /** Repository-relative files this host confirmed are available in the project. */
  workspaceEntries?: readonly string[]
}
export type Environment = {
  readonly project: string
  readonly permissions: readonly Permission[]
  readonly read: (file: string) => Promise<string>
  readonly readBinary?: (file: string) => Promise<Uint8Array<ArrayBuffer>>
  /** Ordered immutable views, up to limit bytes in total. Close on return or abort. */
  readonly readChunks?: (file: string, limit: number, signal: AbortSignal) => AsyncIterable<Uint8Array>
  readonly stdin?: () => Promise<string>
  /** Host-provided raw stdin. It shares ownership with the text channel. */
  readonly stdinBytes?: (signal: AbortSignal) => AsyncIterable<Uint8Array>
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
  /** Only a trusted host selects worker code. Each dispatch owns its workers. */
  readonly trialPool?: (size: number) => TrialPool
  readonly onEvent?: (event: SessionEvent, signal: AbortSignal) => void | Promise<void>
  readonly subscribeFile?: (file: string) => Subscription | Promise<Subscription>
  readonly documents?: Documents
  readonly binaryFiles?: BinaryFiles
  /** Explicit trusted converters. A declaration only contains names. */
  readonly migrations?: Migrations
  /** Explicit host implementations replace the sample plugin registry. */
  readonly plugins?: PluginRegistry
  readonly listFiles?: () => Promise<readonly string[]>
  readonly checkProject?: () => Promise<void>
  /** Generated index of the engine's public functions, or undefined when it was never built. */
  readonly apiIndex?: () => Promise<string | undefined>
  /** Preferred when available, to report the exact index the query read. */
  readonly apiIndexSource?: () => Promise<ApiIndexSource>
}

/** Project host callbacks may rely on class-private state. Preserve their
 * receiver when scoping a command or replacing its cancellation signal. */
export function bindEnvironment(host: Environment): Environment {
  return {
    project: host.project,
    permissions: host.permissions,
    read: host.read.bind(host),
    readBinary: host.readBinary?.bind(host),
    readChunks: host.readChunks?.bind(host),
    stdin: host.stdin?.bind(host),
    stdinBytes: host.stdinBytes?.bind(host),
    signal: host.signal,
    timeoutMs: host.timeoutMs,
    trialPool: host.trialPool?.bind(host),
    onEvent: host.onEvent?.bind(host),
    subscribeFile: host.subscribeFile?.bind(host),
    documents: host.documents,
    binaryFiles: host.binaryFiles,
    migrations: host.migrations,
    plugins: host.plugins,
    listFiles: host.listFiles?.bind(host),
    checkProject: host.checkProject?.bind(host),
    apiIndex: host.apiIndex?.bind(host),
    apiIndexSource: host.apiIndexSource?.bind(host),
  }
}
export function reject(
  code: string,
  path: SourcePath,
  message: string,
  context: EngineIssue['context'] = {},
  cause?: EngineIssue,
): never {
  throw new EngineFault(
    issue(code, {
      kind: 'rejection',
      phase: 'validation',
      path,
      message,
      context,
      ...(cause && { cause }),
    }),
  )
}

export function parse<S extends z.ZodType>(schema: S, raw: unknown, path: SourcePath = []): z.output<S> {
  const result = schema.safeParse(raw)
  if (result.success) return result.data
  throw new z.ZodError(result.error.issues.map((e) => ({ ...e, path: [...path, ...e.path] })))
}

export function failure(error: unknown, requestId: string | null): Response<never> {
  return {
    protocolVersion: '1',
    requestId,
    ok: false,
    error: asIssue(error, 'validation', 'command.invalid'),
    ...(error instanceof LocatedFailure && error.locations && { locations: error.locations }),
    ...(error instanceof ObservedFailure && { observed: error.observed }),
  }
}

export function unwrap<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

export function checkCancelled(signal?: AbortSignal) {
  if (signal?.aborted)
    throw new EngineFault(
      issue('command.cancelled', { kind: 'cancelled', message: '요청이 취소되었습니다.' }),
    )
}
