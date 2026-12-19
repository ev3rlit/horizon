import { z } from 'zod'
import { commandSchema, name, reject } from './protocol.js'
import { describeOperation, describeResource, jsonSchema, operation, type Resource } from './registry.js'

const read = { effect: 'read', permissions: ['read'] } as const
const empty = z.strictObject({})
const descriptor = z.object({
  kind: name,
  aliases: z.array(name),
  summary: z.string(),
  identifier: z.json(),
  operations: z.array(z.json()),
})
export const discovery: Resource[] = [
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
    kind: 'schema',
    aliases: ['schemas'],
    summary: 'Input schemas',
    operations: [
      operation({
        ...read,
        verb: 'get',
        id: 'required',
        summary: 'Show the command declaration schema',
        args: empty,
        result: z.record(z.string(), z.json()),
        run: ({ command }) =>
          command.resource.id === 'command'
            ? jsonSchema(commandSchema)
            : reject('schema.unknown', ['resource', 'id'], '등록되지 않은 스키마입니다.'),
      }),
    ],
  },
]
