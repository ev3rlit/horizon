import { z } from 'zod'
import {
  apiDescribe,
  apiFind,
  apiKinds,
  apiList,
  apiOverview,
  guideDescribe,
  guideFind,
  guideOverview,
  moduleNamed,
} from '../../capability/src/index.js'
import { load, unknownModule } from './functions.js'
import { reject, text } from './protocol.js'
import { operation, type Resource } from './registry.js'

const read = { effect: 'read', permissions: ['read'] } as const
const module = text.describe('Import path or its last part, e.g. gameplay').optional()
const range = {
  limit: z.int().min(1).max(100).describe('Results to return, 10 by default').optional(),
  offset: z.int().min(0).describe('Results to skip').optional(),
}
const texts = z.array(z.string())
const named = z.record(z.string(), z.string())
const separated = (id: string) => [
  ...new Set(
    id
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean),
  ),
]
const listed = z.strictObject({
  returns: z.string().optional(),
  functions: named,
  undescribed: texts.optional(),
})

export const api: Resource = {
  kind: 'api',
  aliases: ['apis'],
  summary: 'Public functions, methods, types and constants, derived from the source',
  identifiers: async ({ env }) => {
    const { functions, types } = await load(env)
    return [...functions, ...types.filter(({ paths }) => paths.length)].map(({ name }) => name)
  },
  operations: [
    operation({
      ...read,
      verb: 'get',
      summary: 'List what each module is for, or everything one module publishes',
      args: z.strictObject({ module }),
      result: z.union([
        z.array(
          z.strictObject({
            module: z.string(),
            summary: z.string().optional(),
            functions: z.int().optional(),
            types: z.int().optional(),
            constants: z.int().optional(),
          }),
        ),
        z.strictObject({
          module: z.string(),
          summary: z.string().optional(),
          functions: z.array(listed).describe('Grouped by the type they return').optional(),
          objects: z
            .record(z.string(), z.strictObject({ summary: z.string().optional(), methods: z.string() }))
            .describe('Types whose values have methods')
            .optional(),
          types: named.optional(),
          constants: named.optional(),
        }),
      ]),
      async run({ env }, args) {
        const index = await load(env)
        if (!args.module) return apiOverview(index)
        return apiList(index, args.module) ?? unknownModule(index, args.module)
      },
    }),
    operation({
      ...read,
      verb: 'find',
      positional: ['query'],
      summary: 'Search names, descriptions, parameters and types with English words',
      args: z.strictObject({
        query: text.describe('A name such as grant, or words such as "stack buff"').optional(),
        module,
        kind: z.enum(apiKinds).describe('Only this kind of declaration').optional(),
        returns: text.describe('Type name it returns, e.g. Handle').optional(),
        accepts: text.describe('Type name one of its parameters takes').optional(),
        ...range,
      }),
      result: z.strictObject({
        total: z.int(),
        offset: z.int(),
        items: z.array(
          z.strictObject({
            id: z.string(),
            kind: z.enum(apiKinds),
            signature: z.string(),
            summary: z.string().optional(),
          }),
        ),
      }),
      async run({ env }, { limit = 10, offset = 0, ...search }) {
        if (!search.query && !search.returns && !search.accepts)
          reject(
            'argument.required',
            ['arguments', 'query'],
            '검색어나 --returns, --accepts 중 하나를 지정하세요.',
          )
        const index = await load(env)
        return apiFind(index, { ...search, limit, offset }) ?? unknownModule(index, search.module!)
      },
    }),
    operation({
      ...read,
      verb: 'describe',
      id: 'required',
      summary:
        'Show signatures, methods, fields, related types and real calls. Separate names with commas',
      args: z.strictObject({ module }),
      result: z.strictObject({
        items: z.array(
          z.strictObject({
            id: z.string(),
            kind: z.enum(apiKinds),
            summary: z.string().optional(),
            import: z.string().describe('Present when it cannot simply be imported').optional(),
            signatures: texts.optional(),
            parameters: named.optional(),
            type: z.string().optional(),
            returns: z.string().optional(),
            deprecated: z.string().optional(),
            text: z.string().optional(),
            constructors: texts.optional(),
            static: texts.optional(),
            methods: texts.optional(),
            properties: texts.optional(),
            examples: z
              .array(z.strictObject({ code: z.string(), file: z.string(), line: z.int() }))
              .optional(),
            aliases: texts.optional(),
            guides: texts.describe('Sections that use it. Open one with describe guide').optional(),
            source: z.string(),
          }),
        ),
        types: z.array(
          z.strictObject({
            id: z.string(),
            text: z.string(),
            summary: z.string().optional(),
            properties: texts.optional(),
            methods: z.string().optional(),
          }),
        ),
        also: named.describe('Members with the same name').optional(),
        ambiguous: z.record(z.string(), texts).optional(),
        missing: texts.optional(),
      }),
      async run({ env, command }, args) {
        const index = await load(env)
        const module = args.module && moduleNamed(index, args.module)
        if (args.module && !module) unknownModule(index, args.module)
        const { missing, ...found } = apiDescribe(index, separated(command.resource.id!), module)
        if (!found.items.length && !found.ambiguous) {
          const similar = [
            ...new Set(
              missing.flatMap((query) =>
                (apiFind(index, { query, limit: 5, offset: 0 })?.items ?? []).map(({ id }) => id),
              ),
            ),
          ]
          reject(
            'api.missing',
            ['resource', 'id'],
            '공개된 API를 찾을 수 없습니다.' +
              (similar.length ? ' 비슷한 이름: ' + similar.join(', ') : ' find api로 검색하세요.'),
            { names: missing, similar },
          )
        }
        return { ...found, ...(missing.length && { missing }) }
      },
    }),
  ],
}

export const guides: Resource = {
  kind: 'guide',
  aliases: ['guides'],
  summary: 'How to use the engine: written guides with runnable code. Begin with describe guide start',
  identifiers: async ({ env }) => (await load(env)).guides.map(({ id }) => id),
  operations: [
    operation({
      ...read,
      verb: 'get',
      summary: 'List the guides by topic, in reading order',
      args: z.strictObject({}),
      result: z.array(z.strictObject({ topic: z.string(), guides: named })),
      run: async ({ env }) => guideOverview(await load(env)),
    }),
    operation({
      ...read,
      verb: 'find',
      positional: ['query'],
      summary: 'Search the text and code of every guide. The guides are written in Korean',
      args: z.strictObject({
        query: text.describe('Korean words, or names used in code such as webglScene'),
        ...range,
      }),
      result: z.strictObject({
        total: z.int(),
        offset: z.int(),
        items: z.array(
          z.strictObject({
            id: z.string(),
            guide: z.string(),
            section: z.string(),
            excerpt: z.string().optional(),
          }),
        ),
      }),
      run: async ({ env }, { query, limit = 10, offset = 0 }) =>
        guideFind(await load(env), { query, limit, offset }),
    }),
    operation({
      ...read,
      verb: 'describe',
      id: 'required',
      summary: 'Read a guide, or one section such as scene#3. Separate several with commas',
      args: z.strictObject({}),
      result: z.strictObject({
        guides: z.array(
          z.strictObject({
            id: z.string(),
            title: z.string(),
            file: z.string(),
            text: z.string(),
            sections: named.describe('Present when the guide is long. Open one by its id').optional(),
          }),
        ),
        missing: texts.optional(),
      }),
      async run({ env, command }) {
        const index = await load(env)
        const { guides, missing } = guideDescribe(index, separated(command.resource.id!))
        if (!guides.length)
          reject(
            'guide.missing',
            ['resource', 'id'],
            '가이드를 찾을 수 없습니다. get guide로 목록을 보세요.',
            { names: missing, available: index.guides.map(({ id }) => id) },
          )
        return { guides, ...(missing.length && { missing }) }
      },
    }),
  ],
}
