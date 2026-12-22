import { z } from 'zod'
import manifest from '../package.json' with { type: 'json' }
import {
  bundleSchema,
  changeSchema,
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
import { scopeCommands } from './context-tools.js'
import { entityQuerySchema } from './query.js'
import { worldEditSchema } from './world.js'
import { pluginFile, selectedFeatures } from './packages.js'
import { commandSchema, name, reject, streamedEvent, text, type Environment } from './protocol.js'
import { operationSchema, responseSchema } from './command-schema.js'
import { describeOperation, describeResource, jsonSchema, operation, type Resource } from './registry.js'

const read = { effect: 'read', permissions: ['read'] } as const
const empty = z.strictObject({})
const schemas: Record<string, z.ZodType> = {
  command: commandSchema,
  response: responseSchema,
  'session-event': streamedEvent,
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
  error: errorSchema,
}
const selectedRead = { ...read, argumentPermissions: { plugins: ['filesystem'] } } as const
async function capabilities(env: Environment, plugins?: string, query?: string) {
  const features = await selectedFeatures(env, plugins)
  return features.search(query).map(({ use, input }) => ({ id: use, options: input }))
}
const capability = z.strictObject({ id: z.string(), options: z.record(z.string(), z.json()) })
const descriptor = z.object({
  kind: name,
  aliases: z.array(name),
  summary: z.string(),
  identifier: z.json(),
  enumerable: z.boolean(),
  operations: z.array(z.json()),
})
export const discovery: Resource[] = [
  {
    kind: 'cli',
    summary: 'Everlight command line and protocol',
    operations: [
      operation({
        ...read,
        verb: 'version',
        defaultResource: true,
        summary: 'Show CLI version and required engine version',
        args: empty,
        result: z.strictObject({
          name: text,
          version: text,
          protocolVersion: z.literal('1'),
          engine: text,
        }),
        run: () => ({
          name: manifest.name,
          version: manifest.version,
          protocolVersion: '1',
          engine: manifest.dependencies['everlight-engine'],
        }),
      }),
    ],
  },
  {
    kind: 'context',
    aliases: ['contexts'],
    summary: 'Host project and isolated reactive context documents',
    schemas: scopeCommands.schemas,
    identifiers: scopeCommands.identifiers,
    suggestions: scopeCommands.suggestions,
    operations: [
      ...scopeCommands.operations,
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
    identifiers: ({ registry }) => registry.list().map((r) => r.kind),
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
    identifiers: ({ registry }) => registry.list().flatMap((r) => r.operations.map((o) => o.verb)),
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
    identifiers: async ({ env, plugins }) => (await capabilities(env, plugins)).map((c) => c.id),
    aliases: ['capabilities'],
    summary: 'Trusted composition features',
    operations: [
      operation({
        ...selectedRead,
        verb: 'find',
        summary: 'Search feature names, descriptions and option fields',
        args: z.strictObject({ query: text, plugins: pluginFile }),
        result: z.array(capability),
        run: ({ env }, args) => capabilities(env, args.plugins, args.query),
      }),
      operation({
        ...selectedRead,
        verb: 'get',
        args: z.strictObject({ plugins: pluginFile }),
        result: z.array(z.string()),
        summary: 'List registered game features',
        run: async ({ env }, args) =>
          (await capabilities(env, args.plugins)).map((feature) => feature.id),
      }),
      operation({
        ...selectedRead,
        verb: 'describe',
        id: 'required',
        args: z.strictObject({ plugins: pluginFile }),
        result: capability,
        summary: 'Show a feature option schema',
        run: async ({ command, env }, args) =>
          (await capabilities(env, args.plugins)).find(
            (feature) => feature.id === command.resource.id,
          ) ?? reject('capability.missing', ['resource', 'id'], '기능을 찾을 수 없습니다.'),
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
    identifiers: ({ registry }) => [...registry.schemas().keys()],
    aliases: ['schemas'],
    summary: 'Declaration and command schemas',
    schemas: { ...schemas, composition: () => gameFeatures.catalog() },
    operations: [
      operation({
        ...selectedRead,
        verb: 'get',
        id: 'optional',
        summary: 'List schemas or scope a command or response to one registered operation',
        args: z.strictObject({
          plugins: pluginFile,
          verb: name
            .describe('Operation verb, paired with --resource for command or response')
            .optional(),
          resource: name.describe('Resource name or alias, paired with --verb').optional(),
          passThrough: z.boolean().describe('Print just the schema or the list of names').optional(),
        }),
        result: z.union([z.record(z.string(), z.json()), z.array(z.string())]),
        async run({ command, registry, env }, { verb, resource, plugins }) {
          const id = command.resource.id
          if (plugins) {
            if (id !== 'composition' || verb || resource)
              reject(
                'input.conflict',
                ['arguments', 'plugins'],
                '플러그인 선택은 composition 스키마에 사용하세요.',
              )
            return (await selectedFeatures(env, plugins)).catalog()
          }
          if (verb || resource) {
            if (!verb || !resource || (id !== 'command' && id !== 'response'))
              reject(
                'input.conflict',
                ['arguments'],
                'command 또는 response 스키마와 함께 동사와 리소스를 모두 지정하세요.',
              )
            return operationSchema(registry, verb, resource, id)
          }
          const available = registry.schemas()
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
