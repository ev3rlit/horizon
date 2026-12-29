import spellimalsLayout from './spellimals.canvas.json' with { type: 'json' }
import trainingLayout from './training.canvas.json' with { type: 'json' }
import { z } from 'zod'
import { checkTree, freeze } from '../../../engine/src/declarations'
import { asIssue, EngineFault, type SourcePath } from '../../../engine/src/result'
import { workspaceSchema, defineWorkspace, type Layout, type Tool } from '../model/workspace'
import { registryFor, type PanelRegistry } from '../model/registry'
import { reject } from '../model/edit'
import { key, ref, label, values, validateProperties, type DefinitionRef } from './definition'
import { sameInput, wireSchema, validateWires, type Wire } from './bindings'

// Names inside a recipe are local. A pin names a public input, never an
// object in a project. The host supplies actual values at instantiation.
const local = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
const member = z.strictObject({
  id: local,
  panel: ref,
  scope: local.optional(),
  pins: z.record(key, local).optional(),
  properties: values.optional(),
})
const change = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('add'), member }),
  z.strictObject({ kind: z.literal('remove'), id: local }),
  z.strictObject({ kind: z.literal('override'), id: local, patch: member.omit({ id: true }).partial() }),
  z.strictObject({ kind: z.literal('arrange'), layout: workspaceSchema.shape.layout }),
  z.strictObject({ kind: z.literal('bind'), wire: wireSchema }),
  z.strictObject({ kind: z.literal('unbind'), to: wireSchema.shape.to }),
])
export const recipeSchema = ref.extend({
  kind: z.literal('everlight.canvas'),
  title: label,
  document: z.literal('world'),
  base: ref.optional(),
  changes: z.array(change).max(1024),
})
export const originSchema = z.strictObject({
  sheet: local,
  recipe: ref,
  tools: z.array(z.strictObject({ local, id: local })).max(256),
})
export type Recipe = z.output<typeof recipeSchema>
export type Member = z.output<typeof member>
export type Change = z.output<typeof change>
export type Plan = {
  members: Member[]
  layout: Layout
  bindings: Wire[]
  inputs: Record<string, 'feature' | 'entity' | 'text'>
}
export const keyOf = ({ id, version }: DefinitionRef) => ({ id, version })
export const nameOf = (r: DefinitionRef) => r.id + '@' + r.version
export function declareCanvas(input: Recipe) {
  checkTree(input)
  return freeze(recipeSchema.parse(input))
}
export const derive = (base: DefinitionRef, id: string, title: string, version = 1): Recipe =>
  declareCanvas({
    kind: 'everlight.canvas',
    document: 'world',
    id,
    version,
    title,
    base: keyOf(base),
    changes: [],
  })
type Transform = (value: Recipe) => Recipe
export const transform =
  (step: Change): Transform =>
  (value) =>
    declareCanvas({ ...value, changes: [...value.changes, step] })
export const compose =
  (...steps: Transform[]): Transform =>
  (value) =>
    steps.reduce((v, f) => f(v), value)
export function standalone(plan: Plan, id: string, title: string, version = 1): Recipe {
  return declareCanvas({
    kind: 'everlight.canvas',
    document: 'world',
    id,
    version,
    title,
    changes: [
      ...plan.members.map((member) => ({ kind: 'add' as const, member })),
      { kind: 'arrange', layout: plan.layout },
      ...plan.bindings.map((wire) => ({ kind: 'bind' as const, wire })),
    ],
  })
}
const view = (ref: string): Layout => ({ ref })
const tabs = (...ids: string[]): Layout => ({ kind: 'tabs', active: 0, children: ids.map(view) })
const tile = (x: number, y: number, width: number, height: number, content: Layout) => ({
  position: [x, y] as [number, number],
  size: [width, height] as [number, number],
  content,
})
const add = (id: string, type: string, pin?: string): Change => ({
  kind: 'add',
  member: { id, panel: { id: type, version: 1 }, ...(pin && { pins: { target: pin } }) },
})
const bind = (a: string, b: string): Change => ({
  kind: 'bind',
  wire: { from: { tool: a, port: 'selection' }, to: { tool: b, port: 'target' } },
})
export const worldCanvas = declareCanvas({
  kind: 'everlight.canvas',
  document: 'world',
  id: 'world',
  version: 1,
  title: '월드',
  changes: [
    add('view', 'viewport'),
    add('following', 'inspector'),
    bind('view', 'following'),
    {
      kind: 'arrange',
      layout: {
        kind: 'canvas',
        children: [tile(0, 0, 790, 580, view('view')), tile(806, 0, 356, 580, view('following'))],
      },
    },
  ],
})
export const compareTowers: Change[] = [
  add('east', 'inspector', 'east'),
  add('west', 'inspector', 'west'),
  {
    kind: 'arrange',
    layout: {
      kind: 'canvas',
      children: [
        tile(0, 0, 730, 690, view('view')),
        tile(746, 0, 380, 690, {
          kind: 'split',
          axis: 'vertical',
          ratio: 0.48,
          children: [view('east'), tabs('west', 'following')],
        }),
      ],
    },
  },
]
export const towers = compose(...compareTowers.map(transform))(
  derive(worldCanvas, 'towers', '첨탑 비교'),
)
export const gameplay = declareCanvas({
  kind: 'everlight.canvas',
  document: 'world',
  id: 'gameplay',
  version: 1,
  title: 'Gameplay',
  changes: [
    add('tree', 'game-hierarchy'),
    add('view', 'viewport'),
    add('props', 'entity-inspector'),
    add('rules', 'rule-editor'),
    add('live', 'runtime-inspector'),
    add('console', 'console'),
    add('issues', 'problems'),
    ...['props', 'rules', 'live', 'console'].map((id) => bind('tree', id)),
    {
      kind: 'arrange',
      layout: {
        kind: 'canvas',
        children: [
          tile(0, 0, 274, 676, view('tree')),
          tile(288, 0, 552, 676, {
            kind: 'split',
            axis: 'vertical',
            ratio: 0.56,
            children: [view('view'), tabs('live', 'console', 'issues')],
          }),
          tile(854, 0, 382, 676, tabs('props', 'rules')),
        ],
      },
    },
  ],
})
export const analysisCanvas = compose(
  transform(add('graph', 'rule-graph')),
  transform(add('trace', 'execution-trace')),
  transform(add('metrics', 'execution-metrics')),
  transform(add('time', 'timeline')),
  transform(add('links', 'signals')),
  transform(bind('tree', 'graph')),
  transform(bind('tree', 'trace')),
  transform({
    kind: 'arrange',
    layout: {
      kind: 'canvas',
      children: [
        tile(0, 0, 255, 748, view('tree')),
        tile(271, 0, 560, 748, {
          kind: 'split',
          axis: 'vertical',
          ratio: 0.52,
          children: [view('view'), tabs('trace', 'console', 'live', 'issues')],
        }),
        tile(847, 0, 407, 748, {
          kind: 'split',
          axis: 'vertical',
          ratio: 0.55,
          children: [tabs('graph', 'props', 'rules', 'links'), tabs('metrics', 'time')],
        }),
      ],
    },
  }),
)(derive(gameplay, 'execution', '실행 분석'))
export const materialCanvas = declareCanvas({
  kind: 'everlight.canvas',
  document: 'world',
  id: 'materials',
  version: 1,
  title: '표면 합성',
  changes: [
    ...[
      'library',
      'assets',
      'declaration',
      'preview',
      'stage',
      'node',
      'inspector',
      'stack',
      'extract',
      'export',
      'issues',
    ].map((id) => add(id, 'material-' + id)),
    {
      kind: 'arrange',
      layout: {
        kind: 'canvas',
        children: [
          tile(0, 0, 280, 746, tabs('library', 'assets', 'declaration')),
          tile(1160, 0, 376, 746, {
            kind: 'split',
            axis: 'vertical',
            ratio: 0.46,
            children: [
              tabs('preview', 'node', 'stage'),
              tabs('inspector', 'stack', 'extract', 'export', 'issues'),
            ],
          }),
        ],
      },
    },
  ],
})
export const trainingCanvas = declareCanvas(recipeSchema.parse(trainingLayout))
export const spellimalsCanvas = declareCanvas(recipeSchema.parse(spellimalsLayout))
export const factory = freeze([
  worldCanvas,
  gameplay,
  towers,
  analysisCanvas,
  materialCanvas,
  trainingCanvas,
  spellimalsCanvas,
])
function validatePlan(
  members: Member[],
  layout: Layout | undefined,
  bindings: Wire[],
  registry: PanelRegistry,
  at: SourcePath,
) {
  if (!members.length) reject('canvas.empty', at, '템플릿에는 도구가 하나 이상 필요합니다.')
  if (!layout) reject('canvas.layout', at, '배치가 없습니다.')
  const inputs: Plan['inputs'] = Object.create(null)
  const panels = new Map(
    members.map((m) => [m.id, registry.get(m.panel.id, m.panel.version, [...at, m.id, 'panel'])]),
  )
  const objects = members.map((m): Tool => {
    const path = [...at, m.id]
    const panel = panels.get(m.id)!
    validateProperties(panel, m.properties ?? {}, path)
    for (const [port, name] of Object.entries(m.pins ?? {})) {
      const input = panel.inputs.find((p) => p.id === port)
      if (
        !input ||
        !['feature', 'entity', 'text'].includes(input.type) ||
        (Object.hasOwn(inputs, name) && inputs[name] !== input.type)
      )
        reject('canvas.input', [...path, 'pins', port], '공개 입력 타입이 일치하지 않습니다. ' + name)
      if (bindings.some((w) => sameInput(w.to, { tool: m.id, port })))
        reject(
          'canvas.pin',
          [...path, 'pins', port],
          '대상 고정과 선택 연결을 동시에 적용할 수 없습니다.',
        )
      inputs[name] = input.type as Plan['inputs'][string]
    }
    for (const p of panel.inputs)
      if (m.properties && Object.hasOwn(m.properties, p.id))
        reject('canvas.private', [...path, 'properties', p.id], '공유 대상은 공개 입력으로 지정하세요.')
    return panel.base === 'viewport'
      ? { id: m.id, kind: 'viewport', document: 'world', selectionScope: m.scope ?? 'scene' }
      : {
          id: m.id,
          kind: 'inspector',
          document: 'world',
          target: m.scope
            ? { kind: 'selection', scope: m.scope }
            : { kind: 'feature', id: 'unselected' },
        }
  })
  defineWorkspace({ id: 'canvas', version: 1, documents: { world: 'world' }, objects, layout })
  validateWires(bindings, (id) => panels.get(id))
  return freeze({ members, layout, bindings, inputs: { ...inputs } })
}
function expand(source: Recipe, base: Plan | undefined, registry: PanelRegistry): Plan {
  const members = new Map(base?.members.map((m) => [m.id, m]))
  let layout = base?.layout
  const bindings = [...(base?.bindings ?? [])]
  const path = ['recipes', nameOf(source), 'changes']
  let i = 0
  try {
    for (const item of source.changes) {
      if (item.kind === 'add') {
        if (members.has(item.member.id))
          reject('canvas.duplicate', ['member', 'id'], '도구 ID가 중복됩니다. ' + item.member.id)
        registry.get(item.member.panel.id, item.member.panel.version, ['member', 'panel'])
        members.set(item.member.id, item.member)
      } else if (item.kind === 'arrange') layout = item.layout
      else if (item.kind === 'bind') bindings.push(item.wire)
      else if (item.kind === 'unbind') {
        const at = bindings.findIndex((w) => sameInput(w.to, item.to))
        if (at < 0) reject('canvas.binding', ['to'], '해제할 연결이 없습니다. ' + item.to.tool)
        bindings.splice(at, 1)
      } else {
        const prior = members.get(item.id)
        if (!prior) reject('canvas.missing', ['id'], '존재하지 않는 도구입니다. ' + item.id)
        if (item.kind === 'remove') members.delete(item.id)
        else {
          const next = { ...prior, ...item.patch }
          registry.get(next.panel.id, next.panel.version, ['patch', 'panel'])
          members.set(item.id, next)
        }
      }
      i++
    }
    return validatePlan([...members.values()], layout, bindings, registry, [])
  } catch (error) {
    const info = asIssue(error, 'validation', 'canvas.invalid')
    throw new EngineFault({
      ...info,
      path: [...path, Math.max(0, Math.min(i, source.changes.length - 1)), ...info.path],
    })
  }
}
export class CanvasLibrary {
  readonly all: Recipe[]
  private plans = new Map<string, Plan>()
  constructor(recipes: Recipe[] = [], registry = registryFor()) {
    this.all = [...factory, ...recipes.map(declareCanvas)]
    const index = new Map<string, Recipe>(),
      visiting = new Set<string>()
    for (const item of this.all) {
      const name = nameOf(item)
      if (index.has(name) || (!factory.includes(item) && factory.some((t) => t.id === item.id)))
        reject('canvas.duplicate', ['recipes', name], '이미 등록된 캔버스입니다. ' + name)
      index.set(name, item)
    }
    const read = (item: Recipe): Plan => {
      const name = nameOf(item),
        prior = this.plans.get(name)
      if (prior) return prior
      if (visiting.has(name))
        reject('canvas.cycle', ['recipes', name, 'base'], '기본 캔버스가 순환합니다. ' + name)
      visiting.add(name)
      const base = item.base && index.get(nameOf(item.base))
      if (item.base && !base)
        reject(
          'canvas.version',
          ['recipes', name, 'base'],
          '요청한 기본 버전이 없습니다. ' + nameOf(item.base),
        )
      const result = expand(item, base && read(base), registry)
      this.plans.set(name, result)
      visiting.delete(name)
      return result
    }
    for (const item of this.all) read(item)
  }
  get(key: DefinitionRef) {
    const plan = this.plans.get(nameOf(key))
    if (!plan) reject('canvas.missing', ['recipes', nameOf(key)], '캔버스가 없습니다. ' + nameOf(key))
    return plan
  }
}
