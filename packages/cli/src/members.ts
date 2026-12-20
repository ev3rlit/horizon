import { z } from 'zod'
import {
  componentsOf,
  errorCode,
  errorKind,
  gameSchema,
  signalKeySchema,
  type GamePlan,
} from './core.js'
import { inspectComponent, fieldNames, fieldSource } from './component-inspection.js'
import { fieldRef } from './field-address.js'
import { declaredEntity, declaredColumn } from './linked-entity.js'
import { portUseSchema } from './core-signals.js'
import { passThrough, readFile } from './contracts.js'
import { assertSessionSource } from './checkpoints.js'
import { sessionRef } from './journal.js'
import { locationSchema } from './locations.js'
import { inspectPlan } from './plan-source.js'
import { author, entityId, type Playback } from './program.js'
import { reject } from './protocol.js'
import { operation, type Call, type IdentifierQuery, type Resource } from './registry.js'
import { attachmentNames, componentLifecycle } from './lifecycle.js'
import { ruleRecipes } from './rule-authoring.js'
import { systemRecipes } from './system-authoring.js'
import { createComponent, qualifiedComponent, valueResource } from './component-authoring.js'

export const view = { ...readFile, session: 'optional' } as const
export const context = { session: sessionRef.optional() }
export const list = z.strictObject({
  ...author,
  entity: entityId.optional(),
  offset: z.int().nonnegative().optional(),
  limit: z.int().min(1).max(10000).describe('Maximum rows to return (default 100)').optional(),
})
const entity = gameSchema.shape.entities.element
const component = entity.shape.components.element
const system = gameSchema.shape.systems.element
const rule = entity.shape.rules.element
const ids = z.array(z.string())
const path = locationSchema.shape.path
const failure = z.strictObject({ code: errorCode, path })
const binding = z.strictObject({ id: entityId, path, uses: z.array(path) })
const report = z.strictObject({ id: entityId, path, handler: path, optional: z.boolean() })
const bound = z.strictObject({
  id: z.string(),
  entity: entityId,
  system: entityId.optional(),
  path,
  trigger: rule.shape.trigger,
  watches: ids
    .describe('Dependencies of an edge or value change, excluding action-only reads')
    .optional(),
})
export const page = <S extends z.ZodType>(item: S) =>
  z.strictObject({ matched: z.int().nonnegative(), items: z.array(item), ...context })
export function slice<T>(rows: Iterable<T>, { offset = 0, limit = 100 }: z.output<typeof list>) {
  let matched = 0
  const items: T[] = []
  for (const row of rows) {
    if (matched >= offset && items.length < limit) items.push(row)
    matched++
  }
  return { matched, items }
}

export async function inspect({ env, command }: Call, args: Playback & { entity?: string }) {
  assertSessionSource(command)
  const source = await inspectPlan(env, args, command.context.session)
  if (args.entity && !source.plan.ir.entities.some((row) => row.id === args.entity))
    reject('entity.missing', ['arguments', 'entity'], '게임에 이 엔티티가 없습니다.', {
      id: args.entity,
    })
  return { plan: source.plan, ...(source.session && { session: source.session }) }
}
export function identifiers(select: (plan: GamePlan, verb?: string) => string[]) {
  return async ({ env, file, data, plugins, session, verb }: IdentifierQuery) => {
    if (!file && !session) return []
    return select((await inspectPlan(env, { file, data, plugins }, session)).plan, verb)
  }
}

function exportOne<T extends z.ZodType>(
  kind: 'entity' | 'system' | 'component',
  schema: T,
  select: (plan: GamePlan, id: string) => z.output<T> | undefined,
) {
  return operation({
    ...view,
    verb: 'export',
    id: 'required',
    summary: 'Return one reusable ' + kind + ' declaration from the linked game',
    args: z.strictObject({ ...author, passThrough }),
    result: schema,
    async run(call, args) {
      const { plan } = await inspect(call, args)
      const id = call.command.resource.id!
      const item = select(plan, id)
      if (!item) reject(kind + '.missing', ['resource', 'id'], '일치하는 선언이 없습니다.', { id })
      return item
    },
  })
}
export const exportEntity = exportOne('entity', entity, ({ ir }, id) => {
  const placement = ir.entities.find((row) => row.id === id)
  return placement && declaredEntity(ir, placement)
})
type LinkedRule = GamePlan['graph']['rules'][number]
function owner(plan: GamePlan, { path }: LinkedRule) {
  if (path[0] === 'systems' && typeof path[1] === 'number') return plan.ir.systems[path[1]].id
}
function* ruleRows(plan: GamePlan, entity?: string, system?: string) {
  for (const row of plan.graph.rules) {
    const name = owner(plan, row)
    if ((entity && row.entity !== entity) || (system && name !== system)) continue
    yield {
      id: row.id,
      entity: row.entity,
      path: row.path,
      trigger: row.trigger,
      ...(row.watches && { watches: row.watches }),
      ...(name && { system: name }),
    }
  }
}
function ruleDeclaration(plan: GamePlan, id: string) {
  const path = plan.graph.rules.find((row) => row.id === id)?.path
  return path && ruleAt(plan, path)
}
export function ruleAt(plan: GamePlan, path: LinkedRule['path']) {
  const [group, index, section, ruleIndex] = path
  if (
    (group !== 'entities' && group !== 'systems') ||
    typeof index !== 'number' ||
    section !== 'rules' ||
    typeof ruleIndex !== 'number'
  )
    return
  return plan.ir[group][index].rules[ruleIndex]
}

const ruleResource: Resource = {
  kind: 'rule',
  aliases: ['rules'],
  summary: 'An entity rule or a system rule bound to one entity',
  schemas: {
    rule,
    'rule-ports': rule.shape.ports.unwrap(),
    'rule-access': rule.shape.access.unwrap(),
  },
  identifiers: identifiers((plan) => plan.graph.rules.map((row) => row.id)),
  operations: [
    ...ruleRecipes,
    operation({
      ...view,
      verb: 'export',
      id: 'required',
      summary: 'Return a bound rule declaration, trigger, effects, access or port contracts',
      args: z.strictObject({
        ...author,
        emit: z.enum(['rule', 'trigger', 'effects', 'ports', 'access']).optional(),
        passThrough,
      }),
      result: z.union([
        rule,
        rule.shape.trigger,
        rule.shape.effects,
        rule.shape.ports.unwrap(),
        rule.shape.access.unwrap(),
      ]),
      async run(call, args) {
        const { plan } = await inspect(call, args)
        const id = call.command.resource.id!
        const item = ruleDeclaration(plan, id)
        if (!item) reject('rule.missing', ['resource', 'id'], '일치하는 선언이 없습니다.', { id })
        if (!args.emit || args.emit === 'rule') return item
        const part = item[args.emit]
        if (!part && args.emit === 'access')
          reject('rule.access.missing', ['arguments', 'emit'], '이 규칙에는 접근 선언이 없습니다.', {
            id,
          })
        if (!part)
          reject('rule.ports', ['arguments', 'emit'], '이 규칙에는 포트 계약이 없습니다.', { id })
        return part
      },
    }),
    operation({
      ...view,
      verb: 'get',
      summary: 'List bound rules in compiler order',
      args: list.extend({ system: entityId.optional() }),
      result: page(bound),
      async run(call, args) {
        const { plan, ...ref } = await inspect(call, args)
        if (args.system && !plan.ir.systems.some((s) => s.id === args.system))
          reject('system.missing', ['arguments', 'system'], '시스템을 찾을 수 없습니다.', {
            id: args.system,
          })
        return { ...slice(ruleRows(plan, args.entity, args.system), args), ...ref }
      },
    }),
    operation({
      ...view,
      verb: 'explain',
      id: 'required',
      summary: 'Show dependencies, scoped values, outputs and possible errors of one bound rule',
      args: z.strictObject(author),
      result: bound.extend({
        reads: ids,
        writes: ids,
        emits: ids,
        failures: z.array(failure),
        handlers: z.array(failure.extend({ kind: errorKind.optional() })),
        relationReads: ids.optional(),
        detailReads: ids.optional(),
        reported: z.array(report).optional(),
        bindings: z.array(binding).optional(),
        access: rule.shape.access,
        ports: z.array(portUseSchema).optional(),
        ...context,
      }),
      async run(call, args) {
        const { plan, ...ref } = await inspect(call, args)
        const id = call.command.resource.id!
        const row = plan.graph.rules.find((r) => r.id === id)
        if (!row) reject('rule.missing', ['resource', 'id'], '연결된 규칙을 찾을 수 없습니다.', { id })
        const system = owner(plan, row)
        const { ports, access } = ruleAt(plan, row.path) ?? {}
        return {
          ...row,
          ...(system && { system }),
          ...(access && { access }),
          ...(ports && { ports }),
          ...ref,
        }
      },
    }),
  ],
}

function* systemRows(plan: GamePlan, entity?: string) {
  // An inactive system has no compiled rules. Several rules can bind the same row.
  const matches = plan.ir.systems.map(() => new Set<string>())
  for (const { path, entity } of plan.graph.rules)
    if (path[0] === 'systems' && typeof path[1] === 'number') matches[path[1]].add(entity)
  for (const [i, row] of plan.ir.systems.entries()) {
    if (entity && !matches[i].has(entity)) continue
    yield {
      id: row.id,
      query: row.query,
      allowEmpty: row.allowEmpty ?? false,
      rules: row.rules.length,
      matches: matches[i].size,
    }
  }
}
function* componentRows(plan: GamePlan, entity?: string) {
  for (const [i, row] of plan.ir.entities.entries()) {
    if (entity && row.id !== entity) continue
    for (const [j, item] of componentsOf(plan.ir, row).entries())
      yield {
        id: row.id + '.' + item.id,
        entity: row.id,
        component: item.id,
        kind: item.kind,
        path: item.kind === 'data' ? ['types', item.id] : ['entities', i, 'components', j],
      }
  }
}
function member(plan: GamePlan, id: string) {
  const [target, key, ...extra] = id.split('.')
  if (!target || !key || extra.length) return
  const row = plan.ir.entities.find((item) => item.id === target)
  const found = row && componentsOf(plan.ir, row).find((item) => item.id === key)
  return found && declaredColumn(plan.ir, found)
}

const systemResource: Resource = {
  kind: 'system',
  identifiers: identifiers((plan) => plan.ir.systems.map((row) => row.id)),
  aliases: ['systems'],
  identifier: entityId,
  summary: 'A game system bound by the compiler',
  schemas: { system },
  operations: [
    ...systemRecipes,
    exportOne('system', system, (plan, id) => plan.ir.systems.find((row) => row.id === id)),
    operation({
      ...view,
      verb: 'get',
      summary: 'List declared systems and count matching entities, including empty systems',
      args: list,
      result: page(
        z.strictObject({
          id: entityId,
          query: system.shape.query,
          rules: z.int(),
          matches: z.int(),
          allowEmpty: z.boolean(),
        }),
      ),
      async run(call, args) {
        const { plan, ...ref } = await inspect(call, args)
        return { ...slice(systemRows(plan, args.entity), args), ...ref }
      },
    }),
    operation({
      ...view,
      verb: 'explain',
      id: 'required',
      summary: 'Show the system rules, component reads and writes',
      args: z.strictObject(author),
      result: z.strictObject({
        ...context,
        id: entityId,
        query: z.array(entityId),
        rules: z.array(z.json()),
        reads: z.array(z.string()),
        writes: z.array(z.string()),
      }),
      async run(call, args) {
        const { plan, ...ref } = await inspect(call, args)
        const id = call.command.resource.id!
        const index = plan.ir.systems.findIndex((system) => system.id === id)
        if (index < 0) reject('system.missing', ['resource', 'id'], '시스템을 찾을 수 없습니다.', { id })
        const rules = plan.graph.rules.filter(
          (rule) => rule.path[0] === 'systems' && rule.path[1] === index,
        )
        const targets = (key: 'reads' | 'writes') => [...new Set(rules.flatMap((rule) => rule[key]))]
        return {
          id,
          ...ref,
          query: plan.ir.systems[index].query,
          rules,
          reads: targets('reads'),
          writes: targets('writes'),
        }
      },
    }),
  ],
}

const componentNames = identifiers((plan, verb) => {
  if (verb === 'explain') return fieldNames(plan)
  const names = Array.from(componentRows(plan), (row) => row.id)
  return verb === 'inspect' ? names.concat(fieldNames(plan)) : names
})
const componentResource: Resource = {
  kind: 'component',
  identifiers: (query) => (query.verb === 'attach' ? attachmentNames(query) : componentNames(query)),
  schemas: { component },
  aliases: ['components'],
  identifier: qualifiedComponent,
  summary: 'Components and tags, addressed as entity.component after linking',
  operations: [
    createComponent,
    ...componentLifecycle,
    inspectComponent,
    exportOne('component', component, member),
    operation({
      ...view,
      verb: 'get',
      summary: 'List resolved components and tags in entity order',
      args: list,
      result: page(
        z.strictObject({
          id: z.string(),
          entity: entityId,
          component: entityId,
          kind: z.union(component.options.map((item) => item.shape.kind)),
          path: locationSchema.shape.path,
        }),
      ),
      async run(call, args) {
        const { plan, ...ref } = await inspect(call, args)
        return { ...slice(componentRows(plan, args.entity), args), ...ref }
      },
    }),
    operation({
      ...view,
      verb: 'explain',
      id: 'required',
      summary: 'Follow transitive data dependencies in compiler order',
      identifier: signalKeySchema,
      args: z.strictObject(author),
      result: z.strictObject({
        ...context,
        id: z.string(),
        dependencies: z.array(z.json()),
        writers: z.array(z.json()),
        source: fieldSource,
      }),
      async run(call, args) {
        const { plan, ...ref } = await inspect(call, args)
        const id = call.command.resource.id!
        const source = plan.sourceOf(fieldRef(id))
        if (!source)
          reject('component.missing', ['resource', 'id'], 'entity.component와 필드 경로를 확인하세요.', {
            id,
          })
        const nodes = new Map(plan.graph.nodes.map((n) => [n.id, n]))
        const required = new Set([id])
        for (const key of required) for (const input of nodes.get(key)?.inputs ?? []) required.add(input)
        const dependencies = plan.graph.nodes.filter((node) => required.has(node.id))
        const writers = plan.graph.rules.filter((rule) => rule.writes.some((key) => required.has(key)))
        return { id, dependencies, writers, source, ...ref }
      },
    }),
  ],
}

export const memberResources = [systemResource, componentResource, valueResource, ruleResource]
