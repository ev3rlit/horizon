import { z } from 'zod'
import {
  canonical,
  describe,
  find,
  indexSchema,
  list,
  modulePaths,
  modulesLike,
  overview,
  type ApiIndex,
} from '../../capability/src/index.js'
import { reject, text, type Environment, type ApiIndexSource } from './protocol.js'
import { operation, type Resource } from './registry.js'

const origin = z.enum(['host', 'project', 'cli'])
export const indexSource = z.strictObject({
  schemaVersion: z.literal(3),
  hash: z.string(),
  fileHash: z.string(),
  origin,
  path: z.string().nullable(),
  attempts: z.array(z.strictObject({ origin, code: z.string() })),
})

// Keep the service usable from the browser SDK as well as the Node host.
export async function digest(text: string) {
  const bytes = new TextEncoder().encode(text)
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return (
    'sha256:' + Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
  )
}

async function readSource(env: Environment): Promise<ApiIndexSource> {
  if (env.apiIndexSource) return env.apiIndexSource()
  const raw = await env.apiIndex?.()
  return {
    raw,
    origin: 'host',
    attempts: [{ origin: 'host', code: raw === undefined ? 'missing' : 'ok' }],
  }
}

/** Read exactly once. The internal hash checks normalized content, the file
 * hash distinguishes even two differently formatted publications. */
export async function lookup(env: Environment) {
  const { raw, origin, path = null, attempts, workspaceEntries } = await readSource(env)
  const location = { origin, path, attempts }
  let schemaVersion: number | null = null
  function invalid(reason: string): never {
    return reject(
      'api.index',
      ['context', 'project'],
      `엔진 API 목록을 읽을 수 없습니다 (${reason}). --project로 발행본을 지정하거나 저장소 루트에서 npm run build:core를 실행하고 호환 CLI를 사용하세요.`,
      { reason, schemaVersion, ...location },
    )
  }
  if (raw === undefined) return invalid('missing')
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return invalid('invalid')
  }
  if (
    value &&
    typeof value === 'object' &&
    'schemaVersion' in value &&
    typeof value.schemaVersion === 'number'
  ) {
    schemaVersion = value.schemaVersion
    if (schemaVersion !== 2 && schemaVersion !== 3) return invalid('unsupported')
  }
  const parsed = indexSchema.safeParse(value)
  if (!parsed.success) return invalid('invalid')
  const index = parsed.data
  // v2 signed the pre-parse object, so a post-parse digest cannot validate it.
  if (index.schemaVersion === 2) return { index, source: undefined, invalid }
  const { hash, ...content } = index
  if (hash !== (await digest(canonical(content)))) return invalid('hashMismatch')
  const source = { ...location, schemaVersion: index.schemaVersion, hash, fileHash: await digest(raw) }
  return { index, source, workspaceEntries, invalid }
}

export async function load(env: Environment): Promise<ApiIndex> {
  return (await lookup(env)).index
}

export async function loadExamples(env: Environment) {
  const result = await lookup(env)
  if (!result.source) return result.invalid('legacy')
  return result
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
