/** Shared declarations for addressing a running game or document. @module */
import { z } from 'zod'
import { EngineFault, issue } from '../result.js'
import { progressCommand, progressQuery } from './progress-schema.js'

const name = z.string().regex(/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}$/)
const counter = z.int().nonnegative()
const address = z.strictObject({
  kind: z.enum(['game', 'worlds', 'model', 'ui', 'authoring']),
  id: name,
  generation: z.int().positive(),
})
const change = z.strictObject({ writer: name, sequence: z.int().positive() })
const write = { target: address, changeId: change }
const payload = z.unknown().refine((value) => value !== undefined)
const editKeys = [
  'patch',
  'history',
  'values',
  'proposal',
  'source',
  'open',
  'configure',
  'progress',
] as const
const edit = z
  .strictObject({
    ...write,
    baseRevision: counter.nullable(),
    pins: z.record(name, z.int().positive()).optional(),
    patch: z
      .array(
        z.strictObject({
          op: z.enum(['test', 'replace']),
          path: z.string().startsWith('/'),
          value: payload,
        }),
      )
      .min(1)
      .optional(),
    history: z.enum(['undo', 'redo']).optional(),
    values: payload.optional(),
    proposal: payload.optional(),
    source: payload.optional(),
    open: payload.optional(),
    configure: payload.optional(),
    progress: progressCommand.optional(),
  })
  .refine((p) => {
    const keys = editKeys.filter((key) => Object.hasOwn(p, key))
    if (keys.length !== 1 || (p.pins !== undefined && p.target.kind !== 'worlds')) return false
    if (p.progress)
      return p.target.kind === 'model' || (p.target.kind === 'ui' && p.baseRevision !== null)
    const allowed = {
      authoring: ['values', 'proposal', 'history'],
      model: ['open', 'values', 'source', 'history'],
      ui: ['proposal', 'history'],
      worlds: ['configure', 'patch'],
      game: ['patch', 'history'],
    }
    return allowed[p.target.kind].includes(keys[0]) && (keys[0] === 'open') === (p.baseRevision === null)
  })
const operation = z.record(z.string(), z.unknown()).refine((p) => Object.keys(p).length > 0)
/** The address is stable across connection changes, never across owner replacement. */
export type LiveTarget = z.infer<typeof address>
/** Validated envelope. Owners validate their specific declaration or operation before committing it. */
export type LiveParams = Record<string, any>
/** An existing execution or authoring document. No transport objects are passed to it. */
export interface LiveOwner {
  kind: LiveTarget['kind']
  id: string
  /** The owner retains prior field values and revalidates disjoint branch writes. */
  rebaseValues?: boolean
  capabilities?: unknown
  observe(): { revision: number | null; [key: string]: unknown }
  query?(params: LiveParams, writer?: string): unknown
  apply?(params: LiveParams, canCommit?: () => void): unknown
  execute?(params: LiveParams): unknown
  source?(): unknown
  checkpoint?(): unknown
  /** Release any display records associated with the revoked writer. Return true if visible state changed. */
  disconnect?(writer: string): boolean
  close?(): void
}
/** The permissions issued by a trusted launcher for a single capability. */
export interface LiveGrant {
  writer?: string
  permissions: readonly (
    'read' | 'edit' | 'configure' | 'play' | 'state' | 'input' | 'write' | 'checkpoint' | 'ticket'
  )[]
  targets?: readonly LiveTarget[]
  operations?: readonly string[]
  slots?: readonly string[]
}
/** Shared method table for the CLI, session and JSON-RPC adapters. */
export const liveMethods = {
  list: {
    schema: z.strictObject({}),
    mode: 'read',
    summary: 'List visible live owners and capabilities',
  },
  observe: {
    schema: z.strictObject({ target: address }),
    mode: 'read',
    summary: 'Read current state and the next change number',
  },
  query: {
    schema: z
      .strictObject({
        target: address,
        receipt: change.optional(),
        source: z.union([z.literal(true), z.strictObject({ path: z.string() })]).optional(),
        query: payload.optional(),
      })
      .refine(
        (p) =>
          Object.keys(p).length === 2 &&
          (!p.query ||
            typeof p.query !== 'object' ||
            !Object.hasOwn(p.query, 'progress') ||
            ((p.target.kind === 'model' || p.target.kind === 'ui') &&
              progressQuery.safeParse(p.query).success)),
      ),
    mode: 'read',
    summary: 'Look up a receipt, source or domain query',
  },
  apply: { schema: edit, mode: 'write', summary: 'Commit one atomic declaration edit' },
  execute: {
    schema: z.strictObject({ ...write, operation }),
    mode: 'write',
    summary: 'Perform one allowed state, event or input operation',
  },
  export: {
    schema: z.strictObject({
      ...write,
      baseRevision: counter,
      roots: z.array(name).min(1).optional(),
      format: z.enum(['game.json', 'game.yaml', 'game.ts', 'model.package', 'ui.package', 'checkpoint']),
      slot: name,
      expected: z.string().nullable(),
    }),
    mode: 'write',
    summary: 'Export a pinned declaration or checkpoint to a host slot',
  },
  subscribe: {
    schema: z.strictObject({ target: address, cursor: counter.optional() }),
    mode: 'stream',
    summary: 'Subscribe to owner observations',
  },
  unsubscribe: {
    schema: z.strictObject({ target: address, subscriptionId: name }),
    mode: 'stream',
    summary: 'Release one subscription',
  },
  ticket: {
    schema: z.strictObject({ origin: z.string().max(256) }),
    mode: 'setup',
    summary: 'Authorize one trusted editor window',
  },
} as const
/** Names below the live namespace. */
export type LiveVerb = keyof typeof liveMethods
export function fail(code: string, context: Record<string, string | number | null> = {}): never {
  throw new EngineFault(issue('live.' + code, { kind: 'rejection', context }))
}
export function validateTarget(target: unknown) {
  return address.parse(target)
}
