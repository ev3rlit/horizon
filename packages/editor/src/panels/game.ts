import { sameData } from '../../../../src/engine/declarations'
import { z } from 'zod'
import {
  id,
  component,
  ruleSchema,
  initialChangeSchema,
  type Rule,
} from '../../../../src/engine/composition/schema'
import { componentsOf } from '../../../../src/engine/composition/model'
import { compileGame } from '../../../../src/engine/composition/simulation'
import * as dsl from '../../../../src/engine/composition/dsl'
import { EngineFault, issue, type SourcePath } from '../../../../src/engine/result'
import type { World } from '../../../../src/engine/world'
import type { DocumentState } from '../model/edit'

export const gameEdit = z.discriminatedUnion('kind', [
  initialChangeSchema.extend({ kind: z.literal('initial') }),
  z.strictObject({ kind: z.literal('create'), name: id }),
  z.strictObject({ kind: z.literal('copy'), owner: id, name: id }),
  z.strictObject({ kind: z.literal('delete-entity'), owner: id }),
  z.strictObject({ kind: z.literal('component'), owner: id, value: component, replace: id.optional() }),
  z.strictObject({ kind: z.literal('delete-component'), owner: id, field: id }),
  z.strictObject({ kind: z.literal('rule'), owner: id, value: ruleSchema, replace: id.optional() }),
  z.strictObject({ kind: z.literal('delete-rule'), owner: id, field: id }),
])
export type GameEdit = z.output<typeof gameEdit>
export const gameCommand = (
  { id: document, revision }: Pick<DocumentState, 'id' | 'revision'>,
  change: GameEdit,
) => ({
  kind: 'game' as const,
  document,
  revision,
  change,
})
function invalid(code: string, path: SourcePath, message: string): never {
  throw new EngineFault(issue(code, { kind: 'rejection', phase: 'validation', path, message }))
}
const origin = ['simulation', 'game', 'entities']
// The linked graph resolves local, qualified, relation and system references.
// Only world playback inputs and renderer channels live outside this graph.
export function usages(world: World, owner: string, field?: string) {
  const score = world.simulation
  if (!score) return []
  const { graph } = compileGame(score.game)
  const uses = new Set<string>()
  const hit = (id: string) =>
    field
      ? id === owner + '.' + field || id.startsWith(owner + '.' + field + '.')
      : id.startsWith(owner + '.')
  const record = (path: SourcePath) => uses.add(['simulation', 'game', ...path].join('.'))
  for (const node of graph.nodes) {
    if (!field && hit(node.id)) continue
    if (node.inputs.some(hit)) record(node.path)
  }
  for (const rule of graph.rules) {
    if (!field && rule.entity === owner) continue
    if (rule.reads.some(hit) || rule.writes.some(hit)) record(rule.path)
  }
  if (!field)
    for (const edge of graph.relations) if (edge.from !== owner && edge.to === owner) record(edge.path)
  if (field) {
    const entity = score.game.entities.find((t) => t.id === owner)
    for (const [i, system] of score.game.systems.entries())
      if (
        system.query.includes(field) &&
        entity &&
        system.query.every((q) => componentsOf(score.game, entity).some((c) => c.id === q))
      )
        record(['systems', i, 'query'])
  }
  for (const [i, b] of score.bindings.entries()) {
    if (b.source.entity === owner && (!field || b.source.component === field))
      uses.add('simulation.bindings.' + i)
  }
  if (!field)
    for (const [i, input] of (score.inputs ?? []).entries())
      if (input.entity === owner) uses.add('simulation.inputs.' + i)
  return [...uses]
}
function removable(world: World, owner: string, field?: string) {
  const refs = usages(world, owner, field)
  if (refs.length)
    invalid(
      'game.inUse',
      [...origin, owner, ...(field ? ['components', field] : [])],
      '사용 중입니다. ' +
        refs.slice(0, 8).join(' · ') +
        ' — 참조를 교체하거나 사용하는 규칙·계산식을 먼저 삭제하세요.',
    )
}
// Takes the isolated working copy of a revision. defineWorld links and
// validates the entire result exactly once at the command batch boundary.
export function applyGame(world: World, change: GameEdit) {
  const score = (world.simulation ??= { game: dsl.game(), bindings: [] })
  const game = score.game,
    entities = game.entities
  if (change.kind === 'initial') {
    const { kind, ...edit } = change
    score.game = structuredClone(compileGame(game).withInitial(edit).ir)
    return
  }
  if (change.kind === 'create' || change.kind === 'copy') {
    const template = change.kind === 'copy' ? entities.find((t) => t.id === change.owner) : undefined
    if (change.kind === 'copy' && !template)
      invalid('entity.missing', origin, '복제할 엔티티가 없습니다.')
    if (entities.some((t) => t.id === change.name))
      invalid('entity.duplicate', [...origin, change.name], '이미 사용 중인 엔티티 ID입니다.')
    score.game = dsl.game(game, dsl.entity(change.name, template ? [structuredClone(template)] : []))
    return
  }
  const index = entities.findIndex((e) => e.id === change.owner)
  const current = entities[index]
  const path = [...origin, index < 0 ? change.owner : index]
  if (!current) invalid('entity.missing', path, '편집 대상이 사라졌습니다. 선택을 확인하세요.')
  if (change.kind === 'delete-entity') {
    removable(world, change.owner)
    entities.splice(index, 1)
    return
  }
  if (change.kind === 'delete-component' || change.kind === 'delete-rule') {
    const group = change.kind === 'delete-component' ? 'components' : 'rules'
    const at = current[group].findIndex((f) => f.id === change.field)
    if (at === -1) invalid('game.missing', [...path, group, change.field], '삭제할 선언이 없습니다.')
    if (group === 'components') removable(world, current.id, change.field)
    current[group].splice(at, 1)
    return
  }
  const group = change.kind === 'component' ? 'components' : 'rules'
  const name = change.value.id
  if (!name || (change.replace && change.replace !== name))
    invalid('game.identity', [...path, group], '이름 있는 선언을 선택하고 수정 중에는 ID를 유지하세요.')
  if (
    change.replace
      ? !current[group].some((f) => f.id === name)
      : current[group].some((f) => f.id === name)
  )
    invalid(
      'game.conflict',
      [...path, group, name],
      change.replace ? '교체할 선언이 사라졌습니다.' : '이미 사용 중인 ID입니다.',
    )
  const member = change.kind === 'rule' ? dsl.rule(name, change.value) : change.value
  const composed = dsl.entity(current.id, current, change.replace ? dsl.override(member) : member)
  if (change.kind === 'rule') current.rules = composed.rules
  else current.components = composed.components
}
export type RuleForm = {
  id: string
  event: string
  field: string
  operation: 'add' | 'subtract' | 'set'
  amount: string
  condition: 'always' | 'above' | 'below' | 'equals'
  threshold: string
}
export function numeric(text: string, path: SourcePath) {
  if (!text.trim() || !Number.isFinite(Number(text))) invalid('game.number', path, '숫자를 입력하세요.')
  return Number(text)
}
export function ruleFromForm(form: RuleForm) {
  const field = id.parse(form.field)
  const amount = numeric(form.amount, ['effects', 'value'])
  const effect =
    form.operation === 'set'
      ? dsl.set(field, amount)
      : dsl.increment(field, form.operation === 'subtract' ? -amount : amount)
  const guarded =
    form.condition === 'always'
      ? effect
      : dsl.guard(
          dsl[form.condition](dsl.ref(field), numeric(form.threshold, ['condition', 'right'])),
          effect,
        )
  return ruleSchema.parse(
    dsl.rule(id.parse(form.id), dsl.when(dsl.event(id.parse(form.event)), guarded)),
  )
}
export function formFromRule(value: Rule): RuleForm | undefined {
  if (value.trigger.kind !== 'event' || !value.id || value.effects.length !== 1) return
  const top = value.effects[0]
  const action = top.kind === 'guard' ? top.effects[0] : top
  if (
    (action.kind !== 'increment' && action.kind !== 'set') ||
    typeof action.value !== 'number' ||
    action.target.kind !== 'ref'
  )
    return
  const form: RuleForm = {
    id: value.id,
    event: value.trigger.name,
    field: action.target.component,
    operation: action.kind === 'set' ? 'set' : action.value < 0 ? 'subtract' : 'add',
    amount: String(action.kind === 'set' ? action.value : Math.abs(action.value)),
    condition: 'always',
    threshold: '0',
  }
  if (top.kind === 'guard') {
    const c = top.condition
    if (!('right' in c) || typeof c.right !== 'number') return
    form.condition = c.kind
    form.threshold = String(c.right)
  }
  // Only offer visual editing if it preserves the full rule declaration.
  return sameData(ruleFromForm(form), value) ? form : undefined
}
