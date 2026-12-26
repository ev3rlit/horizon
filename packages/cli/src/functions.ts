import { z } from 'zod'
import {
  describe,
  find,
  indexSchema,
  list,
  modulePaths,
  modulesLike,
  overview,
  type ApiIndex,
} from '../../capability/src/index.js'
import { reject, text, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

/** The index is build output. A missing or older one must never look like an
 * engine without functions. */
export async function load(env: Environment): Promise<ApiIndex> {
  const raw = await env.apiIndex?.()
  if (raw === undefined)
    reject(
      'api.index',
      ['context', 'project'],
      '엔진 API 목록이 없습니다. 엔진 저장소에서 npm run build:core를 실행하세요.',
    )
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    // The schema reports the same damage as any other invalid content.
  }
  const index = indexSchema.safeParse(value)
  if (!index.success)
    reject(
      'api.index',
      ['context', 'project'],
      '엔진 API 목록이 손상되었거나 이 CLI와 버전이 다릅니다. npm run build:core로 다시 만드세요.',
    )
  return index.data
}

const read = { effect: 'read', permissions: ['read'] } as const
const module = text.describe('Import path or its last part, e.g. composition').optional()
const range = {
  limit: z.int().min(1).max(100).describe('Results to return, 10 by default').optional(),
  offset: z.int().min(0).describe('Results to skip').optional(),
}
const described = z.strictObject({
  id: z.string(),
  summary: z.string().optional(),
  signatures: z.array(z.string()),
  parameters: z.record(z.string(), z.string()).optional(),
  returns: z.string().optional(),
  deprecated: z.string().optional(),
  examples: z.array(z.strictObject({ code: z.string(), file: z.string(), line: z.int() })),
  aliases: z.array(z.string()),
  source: z.string(),
})
const typeText = z.strictObject({
  text: z.string(),
  summary: z.string().optional(),
  source: z.string().optional(),
})
export function unknownModule(index: ApiIndex, module: string): never {
  const candidates = modulesLike(index, module)
  return reject(
    'api.module',
    ['arguments', 'module'],
    candidates.length
      ? `이름이 같은 모듈이 여럿입니다. 전체 경로로 지정하세요: ${candidates.join(', ')}`
      : '공개된 모듈이 아닙니다.',
    { module, available: candidates.length ? candidates : modulePaths(index) },
  )
}

export const functions: Resource = {
  kind: 'function',
  aliases: ['functions'],
  summary: 'Public engine functions derived from the source',
  identifiers: async ({ env }) => (await load(env)).functions.map((item) => item.name),
  operations: [
    operation({
      ...read,
      verb: 'get',
      summary: 'List what each module is for, or every function in one module by the type it returns',
      args: z.strictObject({ module }),
      result: z.union([
        z.array(
          z.strictObject({ module: z.string(), summary: z.string().optional(), functions: z.int() }),
        ),
        z.strictObject({
          module: z.string(),
          summary: z.string().optional(),
          kinds: z.array(
            z.strictObject({
              returns: z.string().describe('Absent when the functions share no named type').optional(),
              functions: z.record(z.string(), z.string()).describe('Name and what it does'),
              undescribed: z.array(z.string()).describe('Names without a description').optional(),
            }),
          ),
        }),
      ]),
      async run({ env }, args) {
        const index = await load(env)
        if (!args.module) return overview(index)
        return list(index, args.module) ?? unknownModule(index, args.module)
      },
    }),
    operation({
      ...read,
      verb: 'find',
      positional: ['query'],
      summary: 'Search names, descriptions, parameters and types with English words',
      args: z.strictObject({
        query: text.describe('Words such as "stack buff"').optional(),
        module,
        returns: text.describe('Type name it returns, e.g. Effect').optional(),
        accepts: text.describe('Type name one of its parameters takes').optional(),
        ...range,
      }),
      result: z.strictObject({
        total: z.int(),
        offset: z.int(),
        items: z.array(
          z.strictObject({ id: z.string(), signature: z.string(), summary: z.string().optional() }),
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
        return find(index, { ...search, limit, offset }) ?? unknownModule(index, search.module!)
      },
    }),
    operation({
      ...read,
      verb: 'describe',
      id: 'required',
      summary: 'Show signatures, types and real calls. Separate several names with commas',
      args: z.strictObject({}),
      result: z.strictObject({
        functions: z.array(described),
        types: z.array(typeText),
        missing: z.array(z.string()).optional(),
      }),
      async run({ env, command }) {
        const index = await load(env)
        const wanted = [...new Set(command.resource.id!.split(',').map((part) => part.trim()))].filter(
          Boolean,
        )
        const { missing, ...found } = describe(index, wanted)
        if (!found.functions.length) {
          const similar = [
            ...new Set(
              missing.flatMap((query) =>
                (find(index, { query, limit: 5, offset: 0 })?.items ?? []).map(({ id }) => id),
              ),
            ),
          ]
          reject(
            'function.missing',
            ['resource', 'id'],
            '공개된 함수를 찾을 수 없습니다.' +
              (similar.length
                ? ' 비슷한 함수: ' + similar.join(', ')
                : ' find function으로 검색하세요.'),
            { names: missing, similar },
          )
        }
        return { ...found, ...(missing.length && { missing }) }
      },
    }),
  ],
}
