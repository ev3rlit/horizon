import { z } from 'zod'
import {
  bundleSchema,
  changeSchema,
  clockSchema,
  errorSchema,
  gameFeatures,
  gameSchema,
  querySchema,
  replaySchema,
  scenarioSchema,
  snapshotSchema,
  standardAlgebra,
  worldSchema,
} from './core.js'
import { sessionDocument } from './checkpoints.js'
import { entityQuerySchema } from './query.js'
import { worldEditSchema } from './world.js'
import { commandSchema, name, reject } from './protocol.js'
import { describeOperation, describeResource, jsonSchema, operation, type Resource } from './registry.js'

const read = { effect: 'read', permissions: ['read'] } as const
const empty = z.strictObject({})
const schemas: Record<string, z.ZodType> = {
  command: commandSchema,
  world: worldSchema,
  'world-edit': worldEditSchema,
  game: gameSchema,
  scenario: scenarioSchema,
  replay: replaySchema,
  changes: changeSchema,
  snapshot: snapshotSchema,
  session: sessionDocument,
  bundle: bundleSchema,
  query: querySchema,
  'entity-query': entityQuerySchema,
  clock: clockSchema,
  error: errorSchema,
}
function capabilities() {
  const option = z.object({
    properties: z.object({
      use: z.object({ const: z.string() }),
      options: z.record(z.string(), z.json()),
    }),
  })
  const schema = z.object({
    properties: z.object({ compose: z.object({ items: z.object({ oneOf: z.array(option) }) }) }),
  })
  return schema.parse(gameFeatures.catalog()).properties.compose.items.oneOf.map(({ properties }) => ({
    id: properties.use.const,
    options: properties.options,
  }))
}
const capability = z.strictObject({ id: z.string(), options: z.record(z.string(), z.json()) })
const descriptor = z.object({
  kind: name,
  aliases: z.array(name),
  summary: z.string(),
  identifier: z.json(),
  operations: z.array(z.json()),
})
export const discovery: Resource[] = [
  {
    kind: 'context',
    aliases: ['contexts'],
    summary: 'The project selected by the current host',
    operations: [
      operation({
        ...read,
        verb: 'get',
        summary: 'Report the explicit project and granted permissions',
        args: empty,
        result: z.strictObject({
          contexts: z.array(
            z.strictObject({
              project: z.string(),
              mode: z.literal('headless'),
              permissions: z.array(name),
            }),
          ),
        }),
        run: ({ env, command }) => ({
          contexts: [
            {
              project: env.project,
              mode: command.context.mode,
              permissions: [...new Set(env.permissions)].sort(),
            },
          ],
        }),
      }),
    ],
  },
  {
    kind: 'resource',
    aliases: ['resources'],
    summary: 'Registered resource types',
    operations: [
      operation({
        ...read,
        verb: 'get',
        summary: 'List executable resources',
        args: empty,
        result: z.strictObject({
          resources: z.array(
            z.strictObject({
              kind: name,
              aliases: z.array(name),
              summary: z.string(),
              verbs: z.array(name),
            }),
          ),
        }),
        run: ({ registry }) => ({
          resources: registry.list().map(({ kind, aliases, summary, operations }) => ({
            kind,
            aliases: aliases ?? [],
            summary,
            verbs: operations.map((op) => op.verb),
          })),
        }),
      }),
      operation({
        ...read,
        verb: 'describe',
        id: 'required',
        summary: 'Show allowed operations, schema, effects and permissions',
        args: empty,
        result: descriptor,
        run: ({ registry, command }) => describeResource(registry.resource(command.resource.id!)),
      }),
    ],
  },
  {
    kind: 'verb',
    aliases: ['verbs'],
    summary: 'Supported verbs',
    operations: [
      operation({
        ...read,
        verb: 'get',
        summary: 'List verbs, optionally for one resource',
        args: z.strictObject({ resource: name.optional() }),
        result: z.strictObject({ resource: name.optional(), verbs: z.array(name) }),
        run({ registry }, args) {
          const resource = args.resource && registry.resource(args.resource)
          const items = resource ? [resource] : registry.list()
          const verbs = [...new Set(items.flatMap((r) => r.operations.map((op) => op.verb)))].sort()
          return { ...(resource && { resource: resource.kind }), verbs }
        },
      }),
      operation({
        ...read,
        verb: 'describe',
        id: 'required',
        summary: 'Look up a verb across resources',
        args: empty,
        result: z.strictObject({ verb: name, resources: z.array(z.json()) }),
        run({ registry, command }) {
          const verb = command.resource.id!
          const resources = registry
            .list()
            .flatMap((r) =>
              r.operations
                .filter((op) => op.verb === verb)
                .map((op) => ({ kind: r.kind, ...describeOperation(op) })),
            )
          if (!resources.length)
            reject('verb.unknown', ['resource', 'id'], '등록되지 않은 동사입니다.', { verb })
          return { verb, resources }
        },
      }),
    ],
  },
  {
    kind: 'capability',
    aliases: ['capabilities'],
    summary: 'Trusted composition features',
    operations: [
      operation({
        ...read,
        verb: 'get',
        args: empty,
        result: z.array(z.string()),
        summary: 'List registered game features',
        run: () => capabilities().map((feature) => feature.id),
      }),
      operation({
        ...read,
        verb: 'describe',
        id: 'required',
        args: empty,
        result: capability,
        summary: 'Show a feature option schema',
        run: ({ command }) =>
          capabilities().find((feature) => feature.id === command.resource.id) ??
          reject('capability.missing', ['resource', 'id'], '기능을 찾을 수 없습니다.'),
      }),
    ],
  },
  {
    kind: 'operation',
    aliases: ['operations'],
    summary: 'Game Algebra operations',
    operations: [
      operation({
        ...read,
        verb: 'get',
        args: empty,
        result: z.array(z.json()),
        summary: 'List numeric operations and versions',
        run: () => standardAlgebra.catalog(),
      }),
    ],
  },
  {
    kind: 'schema',
    aliases: ['schemas'],
    summary: 'Input schemas',
    schemas: { ...schemas, composition: () => gameFeatures.catalog() },
    operations: [
      operation({
        ...read,
        verb: 'get',
        id: 'optional',
        summary: 'List or show the public declaration schemas',
        args: empty,
        result: z.union([z.record(z.string(), z.json()), z.array(z.string())]),
        run({ command, registry }) {
          const id = command.resource.id,
            available = registry.schemas()
          if (!id) return [...available.keys()].sort()
          const schema = available.get(id)
          if (!schema)
            reject('schema.unknown', ['resource', 'id'], '등록되지 않은 스키마입니다.', { id })
          return typeof schema === 'function' ? schema() : jsonSchema(schema)
        },
      }),
    ],
  },
]
