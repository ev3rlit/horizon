import { z } from 'zod'
import {
  apiDescribe,
  apiFind,
  apiKinds,
  apiList,
  apiOverview,
  atSchema,
  checkSchema,
  exampleList,
  exampleFind,
  exampleDescribe,
  fingerprints,
  guardSchema,
  routeSchema,
  type CurrentIndex,
  guideDescribe,
  guideFind,
  guideOverview,
  moduleNamed,
} from '../../capability/src/index.js'
import { indexSource, load, loadExamples, lookup, unknownModule } from './functions.js'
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
        index: indexSource.optional(),
        items: z.array(
          z.strictObject({
            id: z.string(),
            kind: z.enum(apiKinds),
            guideRefs: texts.optional(),
            exampleRefs: texts.optional(),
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
        const { index, source } = await lookup(env)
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
        return { ...(source && { index: source }), ...found, ...(missing.length && { missing }) }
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
      summary: 'Read a guide or a section by key or number, e.g. rendering/shore#resolve or scene#3',
      args: z.strictObject({}),
      result: z.strictObject({
        index: indexSource.optional(),
        guides: z.array(
          z.strictObject({
            links: z
              .array(
                z.strictObject({
                  ref: z.string(),
                  address: z.string(),
                  apiRefs: texts,
                  exampleRefs: texts,
                }),
              )
              .optional(),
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
        const { index, source } = await lookup(env)
        const { guides, missing } = guideDescribe(index, separated(command.resource.id!))
        if (!guides.length)
          reject(
            'guide.missing',
            ['resource', 'id'],
            '가이드를 찾을 수 없습니다. get guide로 목록을 보세요.',
            { names: missing, available: index.guides.map(({ id }) => id) },
          )
        return { ...(source && { index: source }), guides, ...(missing.length && { missing }) }
      },
    }),
  ],
}

const example = z.strictObject({ id: z.string(), summary: z.string(), variants: texts })
const call = z.strictObject({
  api: z.string(),
  via: z.string(),
  at: atSchema,
  through: z.array(z.strictObject({ id: z.string(), at: atSchema, declaration: atSchema })),
  guards: z.array(guardSchema),
  state: routeSchema.shape.state,
})
const page = z.strictObject({
  index: indexSource,
  total: z.int().nonnegative(),
  offset: z.int().nonnegative(),
  items: z.array(example),
})
const result = checkSchema.shape.result.unwrap()
const check = z.strictObject({
  basis: z.literal('index'),
  status: z.enum(['unverified', 'stale', 'failed', 'matched']),
  changed: z.array(fingerprints.keyof()),
  scope: checkSchema.shape.scope,
  profile: z.string(),
  checkId: z.string(),
  observed: result.shape.observed.nullable(),
  artifact: result.shape.artifact.nullable(),
  artifactAccess: z.literal('reference'),
})

function rejectFilter(
  index: CurrentIndex,
  failure: Extract<ReturnType<typeof exampleFind>, { error: string }>,
): never {
  if (failure.error === 'api.module') return unknownModule(index, failure.module)
  const { error, api } = failure
  if (error === 'api.ambiguous')
    return reject(
      error,
      ['arguments', 'api'],
      '전체 API 경로로 지정하세요. ' + failure.candidates.join(', '),
      { api, candidates: failure.candidates },
    )
  if (error === 'api.moduleMismatch')
    return reject(error, ['arguments', 'api'], `${api}는 ${failure.module}에서 공개되지 않습니다.`, {
      api,
      module: failure.module!,
    })
  return reject(error, ['arguments', 'api'], '공개된 API를 찾을 수 없습니다. ' + api, { api })
}

export const examples: Resource = {
  kind: 'example',
  aliases: ['examples'],
  summary: 'Inspect indexed examples, their call paths, guide sections and published checks',
  identifiers: async ({ env }) =>
    (await loadExamples(env)).index.catalog.entries.map((entry) => entry.id),
  operations: [
    operation({
      ...read,
      verb: 'get',
      summary: 'List examples, optionally by a module whose API they call',
      args: z.strictObject({ module, ...range }),
      result: page,
      async run({ env }, { limit = 10, offset = 0, module }) {
        const { index, source } = await loadExamples(env)
        const found = exampleList(index, { module, limit, offset })
        if ('error' in found) return rejectFilter(index, found)
        return { index: source, ...found }
      },
    }),
    operation({
      ...read,
      verb: 'find',
      positional: ['query'],
      summary: 'Find examples by words or calls. Use a query, --api or --module',
      args: z.strictObject({
        query: text.describe('A name, guide keyword or description').optional(),
        api: text
          .describe('Public API name or path such as @everlight/rendering/features#terrain')
          .optional(),
        module,
        ...range,
      }),
      result: page.extend({
        items: z.array(
          example.extend({
            matchedBy: z.array(z.enum(['module', 'api', 'id', 'keyword', 'helper', 'summary', 'title'])),
            callCount: z.int().positive().optional(),
            call: call.optional(),
          }),
        ),
      }),
      async run({ env }, { limit = 10, offset = 0, query, module, api }) {
        if (!query?.trim() && !api && !module)
          reject(
            'argument.required',
            ['arguments', 'query'],
            '검색어나 --api, --module 중 하나를 지정하세요.',
          )
        const { index, source } = await loadExamples(env)
        const found = exampleFind(index, { query, module, api, limit, offset })
        if ('error' in found) return rejectFilter(index, found)
        return { index: source, ...found }
      },
    }),
    operation({
      ...read,
      verb: 'describe',
      id: 'required',
      summary: 'Inspect source branches and checks. Separate IDs with commas, e.g. calm,shore@base',
      args: z.strictObject({}),
      result: z.strictObject({
        index: indexSource,
        items: z.array(
          example.extend({
            variant: z.string(),
            project: z.string(),
            entry: z.string(),
            export: z.string(),
            sourceAccess: z.enum(['workspace', 'reference']),
            calls: z.array(call),
            inputs: z.array(routeSchema.shape.inputs.element.extend({ owner: z.string() })),
            guideRefs: texts,
            incomplete: z.array(atSchema),
            checks: z.array(check),
          }),
        ),
        missing: texts.optional(),
        ambiguous: z.record(z.string(), texts).optional(),
      }),
      async run({ env, command }) {
        const names = command.resource.id!.split(',').map((name) => name.trim())
        if (names.includes(''))
          reject('argument.required', ['resource', 'id'], '빈 예제 ID를 포함할 수 없습니다.')
        const { index, source, workspaceEntries } = await loadExamples(env)
        const { items, missing, ambiguous, variants } = exampleDescribe(index, names, workspaceEntries)
        const multiple = Object.keys(ambiguous).length > 0
        if (!items.length) {
          const choices = Object.values(ambiguous).flat()
          const details = [
            ...missing,
            ...choices,
            ...Object.entries(variants).map(([id, values]) => id + ' @' + values.join(', @')),
          ]
          reject(
            multiple ? 'example.ambiguous' : 'example.missing',
            ['resource', 'id'],
            (multiple ? '예제 전체 경로를 지정하세요. ' : '예제나 변형을 찾을 수 없습니다. ') +
              details.join(', '),
            { missing, ambiguous, variants },
          )
        }
        return {
          index: source,
          items,
          ...(missing.length && { missing }),
          ...(multiple && { ambiguous }),
        }
      },
    }),
  ],
}
