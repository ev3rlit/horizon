import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { id } from '../identifier.js'
import {
  asIssue,
  EngineFault,
  issue,
  schemaIssue,
  type EngineIssue,
  type SourcePath,
} from '../result.js'

const room = z.strictObject({
  id,
  world: id,
  owner: id,
  driver: z.strictObject({ kind: id, source: id }),
  publish: z.strictObject({ replication: id, after: id }),
  recovery: id,
  timing: z
    .strictObject({
      seats: z.array(id).min(1),
      levels: z
        .array(z.strictObject({ action: id, neutral: z.number(), holdSteps: z.int().nonnegative() }))
        .default([]),
      simultaneous: z.array(z.strictObject({ actions: z.array(id).min(2), resolve: id })).default([]),
      decisionSteps: z.int().min(1).max(1_000_000).default(1),
    })
    .optional(),
  commands: z
    .strictObject({
      version: z.literal(2),
      boundary: z.literal('beforeStep'),
      history: z.int().positive(),
    })
    .optional(),
})
const document = z.strictObject({
  version: z.literal(1),
  rooms: z.array(room.partial().required({ id: true })).min(1),
})
const sourceName = z.string().min(1)
const fragment = document.extend({ source: sourceName })
const namedParts = z.array(z.array(z.looseObject({ source: sourceName })))

export type RoomDeclaration = z.infer<typeof room>
export type RoomFragments = readonly z.infer<typeof fragment>[]
type Paths = { [K in keyof RoomDeclaration as Exclude<K, 'id'>]: SourcePath }
export type RoomDefinition = { spec: RoomDeclaration; paths: Paths }

export function rejectLink(
  code: string,
  path: SourcePath,
  cause?: EngineIssue,
  context: EngineIssue['context'] = {},
): never {
  throw new EngineFault(
    issue('hosting.' + code, {
      kind: 'rejection',
      phase: 'compile',
      path,
      context,
      ...(cause && { cause }),
    }),
  )
}

function parse<T>(schema: z.ZodType<T>, input: unknown, prefix: SourcePath = []): T {
  try {
    checkTree(input)
    return schema.parse(input)
  } catch (error) {
    const cause = asIssue(error)
    rejectLink('invalid', [...prefix, ...cause.path], cause)
  }
}

/** Record a named, serializable room fragment. Required room attributes are checked at link time. */
export function roomFragment(source: string, input: unknown): RoomFragments {
  parse(sourceName, source, ['source'])
  return freeze([{ source, ...parse(document, input, [source]) }])
}

/** Combine room fragments without losing their original names or row numbers. */
export function composeRooms(...parts: RoomFragments[]): RoomFragments {
  // Check the entire tree and its budget before reading names. Validate each
  // body in source order so even schema errors refer to the original row.
  const entries = parse(namedParts, parts).flat()
  entries.sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0))
  return freeze(
    entries.map((entry) => {
      const result = fragment.safeParse(entry)
      if (!result.success) {
        const cause = schemaIssue(result.error, [entry.source])
        rejectLink('invalid', cause.path, cause)
      }
      return result.data
    }),
  )
}

// Conflict selection depends only on room id, attribute and the two source
// paths, never on the order or grouping in which fragments were composed.
export function assemble(rooms: RoomFragments) {
  type Row = { value: RoomFragments[number]['rooms'][number]; source: string; index: number }
  const groups = new Map<string, Row[]>()
  const parts = composeRooms(rooms)
  if (!parts.length) rejectLink('invalid', ['rooms'])
  const duplicate = parts.find((part, i) => i > 0 && part.source === parts[i - 1].source)
  for (const { source, rooms } of parts) {
    for (const [i, value] of rooms.entries()) {
      const rows = groups.get(value.id) ?? []
      rows.push({ value, source, index: i })
      groups.set(value.id, rows)
    }
  }
  const result: RoomDefinition[] = []
  for (const id of [...groups.keys()].sort()) {
    const rows = groups.get(id)!
    // Distinct fragments may accidentally cite the same source. Report
    // ownership conflicts first, ordered by the original row within it.
    if (duplicate)
      rows.sort((a, b) => (a.source === b.source ? a.index - b.index : a.source < b.source ? -1 : 1))
    const paths = {} as Paths
    const input: Record<string, unknown> = { id }
    for (const name of [
      'commands',
      'driver',
      'owner',
      'publish',
      'recovery',
      'timing',
      'world',
    ] as const) {
      for (const { value, source, index } of rows) {
        if (value[name] === undefined) continue
        const at = [source, 'rooms', index, name]
        if (paths[name]) {
          const code = name === 'owner' || name === 'driver' ? name : 'conflict'
          rejectLink(code, paths[name], issue('hosting.' + code, { phase: 'compile', path: at }), { id })
        }
        paths[name] = at
        input[name] = value[name]
      }
    }
    result.push({ spec: parse(room, input, [rows[0].source, 'rooms', rows[0].index]), paths })
  }
  if (duplicate) {
    const path = [duplicate.source, 'source']
    rejectLink('conflict', path, issue('hosting.conflict', { phase: 'compile', path }))
  }
  return freeze(result)
}
