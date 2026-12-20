import { z } from 'zod'
import {
  asIssue,
  above,
  below,
  equals,
  not,
  and,
  atLeast,
  ref,
  compileGame,
  conditionSchema,
  type Expression,
  type GamePlan,
  type SourcePath,
  openCatalogs,
  querySchema,
  domainSchema,
  sweepSphere,
  type Body,
  type Simulation,
} from './core.js'
import { catalogRecipes } from './catalog-authoring.js'
import { passThrough, readFile } from './contracts.js'
import { readOperand, located, readSource, source, type Diagnose } from './input.js'
import { overlaidSource, remapSource } from './locations.js'
import { entityId } from './program.js'
import { edge, relatedFields, relations } from './related.js'
import { storedColumns } from './linked-entity.js'
import { parse, reject, inputFile, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const comparisons = {
  '<': below,
  '>': above,
  '==': equals,
  '!=': (a: Expression, b: Expression) => not(equals(a, b)),
  '<=': (a: Expression, b: Expression) => not(above(a, b)),
  '>=': atLeast,
}
const address = z.strictObject({ component: entityId, path: z.array(entityId).min(1).max(32) })
type Field = { component: string; path?: string[] }
function field(value: string): Field {
  const [component, ...path] = value.split('.')
  return path.length ? { component, path } : { component }
}
function display(value: string | Field) {
  return typeof value === 'string' ? value : [value.component, ...(value.path ?? [])].join('.')
}
const predicate = z.strictObject({
  component: entityId,
  path: address.shape.path.optional(),
  op: z.enum(['<', '>', '==', '!=', '<=', '>=']),
  value: z.number(),
})
const limit = z.int().min(1).max(10000)
const fields = z.array(entityId).min(1).max(128)
export const entityQuerySchema = z.strictObject({
  named: entityId.optional(),
  with: fields.optional(),
  within: z
    .strictObject({
      kind: z.literal('sphere'),
      center: z.tuple([z.number(), z.number(), z.number()]),
      radius: domainSchema.shape.commands.element.options[1].shape.radius,
      layer: entityId.optional(),
    })
    .optional(),
  predicate: conditionSchema.optional(),
  where: z.array(predicate).min(1).max(64).optional(),
  ...relatedFields,
  sort: z
    .strictObject({
      component: entityId,
      path: address.shape.path.optional(),
      order: z.enum(['asc', 'desc']),
    })
    .optional(),
  select: z
    .array(z.union([entityId, address]))
    .min(1)
    .max(128)
    .optional(),
  limit: limit.optional(),
})
type Query = z.output<typeof entityQuerySchema>
export const queryOptions = {
  named: entityId.describe('Begin with a named game query in engine order').optional(),
  query: inputFile('Entity query in a JSON or YAML file (- for stdin)').optional(),
  predicate: inputFile(
    'Engine condition file evaluated relative to each matching entity (- for stdin)',
  ).optional(),
  with: text.describe('Required components, comma separated').optional(),
  where: text.describe('One numeric comparison, e.g. speed < 4').optional(),
  within: text
    .describe('Intersect domain bodies with sphere:x,y,z,r in the domain coordinate unit')
    .optional(),
  layer: entityId.describe('Body layer used by --within').optional(),
  select: text.describe('Components or fields to include, e.g. Health.current,Mass').optional(),
  sort: text.describe('Numeric field, optionally followed by :desc or :asc').optional(),
  relatedTo: text.describe('Follow a link from entity/<id>').optional(),
  relation: entityId.describe('Forward or inverse relation name').optional(),
  reverse: z.boolean().describe('Follow the role in the opposite direction').optional(),
  include: text.describe('Include edges and attributes for these comma-separated roles').optional(),
  limit: limit.optional(),
}
type Options = z.infer<z.ZodObject<typeof queryOptions>>
function comparison(raw: string) {
  const match =
    /^\s*([^\s<>=!]+)\s*(<=|>=|==|!=|<|>)\s*(-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?)\s*$/.exec(raw)
  if (!match || !Number.isFinite(Number(match[3])))
    reject('query.predicate', ['arguments', 'where'], '컴포넌트, 비교 연산자, 유한한 숫자를 지정하세요.')
  return { ...field(match[1]), op: match[2], value: Number(match[3]) }
}
function sphere(raw: string, layer?: string) {
  const parts = raw.slice('sphere:'.length).split(',')
  if (
    !raw.startsWith('sphere:') ||
    parts.length !== 4 ||
    !parts.every((item, i) =>
      /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(i === 3 ? item.replace(/m$/, '') : item),
    )
  )
    reject('query.sphere', ['arguments', 'within'], 'sphere:x,y,z,r 형식의 구를 지정하세요.')
  return {
    kind: 'sphere',
    center: parts.slice(0, 3).map(Number),
    radius: Number(parts[3].replace(/m$/, '')),
    ...(layer && { layer }),
  }
}
function components(value: string) {
  return value.split(',').map((item) => item.trim().replace(/^component:/, ''))
}
function fieldPath(query: Query, field: string): SourcePath {
  const required = query.with?.indexOf(field) ?? -1
  if (required >= 0) return ['with', required]
  const comparison = query.where?.findIndex((p) => display(p) === field) ?? -1
  if (comparison >= 0) return ['where', comparison, 'component']
  const column = query.select?.findIndex((item) => display(item) === field) ?? -1
  if (column >= 0) return ['select', column]
  return query.sort && display(query.sort) === field ? ['sort', 'component'] : []
}

// Keep the engine path (including the implicit conjunction) in the issue.
// Only its source range is projected onto the document the user supplied.
function querySource(query: Query, input: Diagnose, embedded: boolean): Diagnose {
  return (error) => {
    if (error.path[0] === 'arguments' && !embedded) return []
    return remapSource(input, input, (path) => {
      if (embedded && error.code === 'query.missing') return ['named']
      if (path[0] === 'arguments') {
        switch (path[1]) {
          case 'query':
            return fieldPath(query, String(error.context.component))
          case 'relatedTo':
            return ['related', 'entity']
          case 'relation':
            return ['related', 'relation']
          case 'layer':
            return ['within', 'layer']
          default:
            return path.slice(1)
        }
      }
      const condition =
        query.where && query.predicate && path[0] === 'conditions' && path[1] === 1
          ? path.slice(2)
          : path
      return embedded && query.predicate ? ['predicate', ...condition] : condition
    })(error)
  }
}
function selector(query: Query, diagnose?: Diagnose, embedded = false) {
  const locate = diagnose && querySource(query, diagnose, embedded)
  return (run: Simulation, bodies?: readonly Body[], plan?: GamePlan) => {
    const select = () => selectEntities(run, query, bodies, plan)
    return locate ? located(locate, select) : select()
  }
}

export async function entityQuery(env: Environment, args: Options) {
  if (args.query) {
    if (
      Object.keys(queryOptions).some(
        (key) => key !== 'query' && args[key as keyof Options] !== undefined,
      )
    )
      reject(
        'query.conflict',
        ['arguments', 'query'],
        '질의 파일과 개별 조건을 함께 지정할 수 없습니다.',
      )
    const input = await readOperand(env, args.query, 'query')
    const prefix = ['arguments', 'query']
    const query = located(overlaidSource(input.diagnose, prefix, input.diagnose), () =>
      parse(entityQuerySchema, input.value, prefix),
    )
    return selector(query, input.diagnose, true)
  }
  if (args.layer && !args.within)
    reject('query.sphere', ['arguments', 'layer'], '레이어에는 공간 조건이 필요합니다.')
  if (!!args.relatedTo !== !!args.relation || (args.reverse !== undefined && !args.relatedTo))
    reject('query.relation', ['arguments', 'relation'], '관계와 출발 엔티티를 모두 지정하세요.')
  const [component, ...order] = args.sort?.split(':') ?? []
  const input = args.predicate ? await readOperand(env, args.predicate, 'predicate') : undefined
  const prefix = ['arguments', 'predicate']
  const condition =
    input &&
    located(overlaidSource(input.diagnose, prefix, input.diagnose), () =>
      parse(conditionSchema, input.value, prefix),
    )
  const query = parse(
    entityQuerySchema,
    {
      ...(input && { predicate: condition }),
      ...(args.named && { named: args.named }),
      ...(args.within && { within: sphere(args.within, args.layer) }),
      ...(args.with && { with: components(args.with) }),
      ...(args.select && {
        select: components(args.select).map((name) => (name.includes('.') ? field(name) : name)),
      }),
      ...(args.where && { where: [comparison(args.where)] }),
      ...(args.sort && {
        sort: { ...field(component!), order: order.length ? order.join(':') : 'asc' },
      }),
      ...(args.relatedTo && {
        related: {
          entity: args.relatedTo.replace(/^entity\//, ''),
          relation: args.relation,
          ...(args.reverse !== undefined && { reverse: args.reverse }),
        },
      }),
      ...(args.include && { include: components(args.include) }),
      ...(args.limit !== undefined && { limit: args.limit }),
    },
    ['arguments'],
  )
  return selector(query, input?.diagnose)
}
export const page = z.strictObject({
  time: z.number(),
  query: entityQuerySchema,
  matched: z.int().nonnegative(),
  items: z.array(
    z.strictObject({
      id: entityId,
      values: z.record(z.string(), z.json()),
      relations: z.record(entityId, z.array(edge)).optional(),
    }),
  ),
})
/** Membership and relationship traversal use the actual ECS layout. Sorting,
 * filtering and projection apply only to observations, never to game state. */
function selectEntities(run: Simulation, query: Query, bodies?: readonly Body[], plan?: GamePlan) {
  const { where = [], sort, select } = query
  // Archetypes describe membership (including tags). A struct may yield many
  // numeric columns and a tag none. Never use the storage layout as membership.
  const members = new Set(run.graph.archetypes.flatMap((shape) => shape.components))
  const numeric = new Map(run.graph.columns.map((c) => [c.component, c.entities]))
  const columns = [...run.graph.columns, ...storedColumns(run, numeric)]
  const readable = new Map(columns.map((c) => [c.component, c.entities]))
  const required = new Set<string>()
  const owners = new Set<readonly string[]>()
  function requireField(item: string | Field, fields: ReadonlyMap<string, readonly string[]>) {
    const component = display(item)
    const scope = fields.get(component)
    if (typeof item === 'string' ? !members.has(item) : !scope)
      reject(
        'query.component',
        ['arguments', 'query'],
        '게임의 구성과 필드 경로를 확인하세요. 정렬과 수치 비교에는 숫자가 필요합니다.',
        { component },
      )
    if (typeof item !== 'string' && scope) owners.add(scope)
    required.add(typeof item === 'string' ? item : item.component)
  }
  query.with?.forEach((item) => requireField(item, readable))
  where.forEach((item) => requireField(item, numeric))
  select?.forEach((item) => requireField(item, readable))
  if (sort) requireField(sort, numeric)
  const entities = new Set(run.ir.entities.map((e) => e.id))
  const links = relations(run, query, entities)
  let ids = required.size ? run.query(...required) : [...entities]
  // Component membership alone does not imply a particular field exists.
  for (const scope of owners) {
    const present = new Set(scope)
    ids = ids.filter((id) => present.has(id))
  }
  ids = links.match(ids)
  const within = query.within
  if (within) {
    if (!bodies)
      reject(
        'query.spatialDomain',
        ['arguments', 'within'],
        '공간 질의에는 도메인 선언 또는 도메인 세션이 필요합니다.',
      )
    if (within.layer && !bodies.some((body) => body.layer === within.layer))
      reject('query.layer', ['arguments', 'layer'], '도메인에 이 레이어가 없습니다.', {
        layer: within.layer,
      })
    const intersected = new Set<string>()
    for (const body of bodies) {
      if (within.layer && within.layer !== body.layer) continue
      const center = body.center.map((x) => (typeof x === 'number' ? x : run.read(x))) as [
        number,
        number,
        number,
      ]
      if (sweepSphere(within.center, within.center, within.radius, center, body.radius))
        intersected.add(body.entity)
    }
    ids = ids.filter((id) => intersected.has(id))
  }
  const terms = where.map(({ component, path, op, value }) =>
    comparisons[op](ref(component, path), value),
  )
  const simple = terms.length ? and(...terms) : undefined
  const condition =
    simple && query.predicate ? and(simple, query.predicate) : (simple ?? query.predicate)
  let matches = ids
  if (condition) {
    const current = plan ?? compileGame(run.ir)
    matches = ids.filter((id) => unwrap(unwrap(current.predicate(id, condition)).evaluate(run)))
  }
  if (sort) {
    const direction = sort.order === 'desc' ? -1 : 1
    const read = (id: string) => run.read(ref(id, sort.component, ...(sort.path ?? [])))
    matches.sort((a, b) => direction * (read(a) - read(b)) || (a < b ? -1 : a > b ? 1 : 0))
  }
  const page = new Map(
    matches
      .slice(0, query.limit)
      .map((id) => [id, new Map<string, Exclude<ReturnType<Simulation['value']>, undefined>>()]),
  )
  const selected = select && new Set(select.map(display))
  for (const { component: key, entities: owners } of columns) {
    const { component, path } = field(key)
    if (selected && !selected.has(key) && !selected.has(component)) continue
    for (const id of owners) {
      const row = page.get(id)
      if (!row) continue
      const value = run.value(ref(id, component, ...(path ?? [])))
      if (value !== undefined) row.set(key, value)
    }
  }
  return {
    time: run.time,
    query,
    matched: matches.length,
    items: Array.from(page, ([id, values]) => ({
      id,
      values: Object.fromEntries(values),
      ...links.project(id),
    })),
  }
}

export const catalog: Resource = {
  kind: 'catalog',
  aliases: ['catalogs'],
  summary: 'Indexed game data and declared relationships',
  operations: [
    ...catalogRecipes,
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Validate the bundle, indexes, keys and links',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        z.strictObject({
          valid: z.literal(true),
          schemaVersion: z.int(),
          collections: z.array(z.strictObject({ id: z.string(), count: z.int() })),
        }),
        z.record(z.string(), z.json()),
      ]),
      async run({ env }, args) {
        const input = await readSource(env, args)
        const store = input.interpret(openCatalogs)
        if (args.passThrough) return input.value
        return {
          valid: true,
          schemaVersion: store.schemaVersion,
          collections: store.collections.map((id) => ({ id, count: store.collection(id).count })),
        }
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Run a typed select and follow declaration against a catalog',
      args: z.strictObject({ ...source, data: inputFile('Catalog bundle file (- for stdin)') }),
      result: z.strictObject({
        schemaVersion: z.int(),
        query: querySchema,
        items: z.array(z.record(z.string(), z.json())),
      }),
      async run({ env }, args) {
        const input = await readSource(env, args)
        const query = input.interpret(querySchema.parse)
        const store = (await readOperand(env, args.data, 'data')).interpret(openCatalogs)
        return input.interpret(() => {
          try {
            return { schemaVersion: store.schemaVersion, query, items: store.query(query) }
          } catch (error) {
            reject(
              'catalog.query',
              ['arguments', 'file'],
              '카탈로그 질의를 확인하세요.',
              {},
              asIssue(error),
            )
          }
        })
      },
    }),
  ],
}
