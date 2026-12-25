import type { SourcePath } from '../result.js'
import { CompositionError } from './calculation.js'
import { executionOrder, DependencyCycle } from './graph.js'
import { sameData } from '../declarations.js'
import { maxEntityComponents } from './schema.js'
import { inRow } from './tables.js'
import type {
  Component,
  Condition,
  Entity,
  Game,
  StoredType,
  Layer,
  Location,
  NumericType,
  Ref,
  Values,
  ValueType,
  InitialChange,
} from './schema.js'

/** Only validated identifier tokens enter physical column names. */
export function columnOf({ component, path }: Pick<Location, 'component' | 'path'>) {
  return path?.length ? [component, ...path].join('.') : component
}
export function keyOf(ref: Omit<Ref, 'kind'>, local?: string) {
  if (
    ref.component.includes('.') ||
    ref.entity?.includes('.') ||
    ref.path?.some((token) => token.includes('.'))
  )
    throw new CompositionError(['component'], '필드 경로를 별도 토큰으로 지정하세요.', 'field.path')
  return (ref.entity ?? local) + '.' + columnOf(ref)
}

/** The first unresolved segment is shared by diagnostics and typed ports. */
export function fieldAt(type: ValueType | undefined, path: readonly string[] = []) {
  for (const [index, token] of path.entries()) {
    if (type?.type !== 'struct' || !Object.hasOwn(type.fields, token))
      return { type: undefined, token: index }
    type = type.fields[token]
  }
  return { type, token: path.length - 1 }
}

export type FieldSource = {
  ref: Ref
  definition: SourcePath
  placement: SourcePath
  bases: string[]
  inputs: SourcePath[]
}
export type NumericField = FieldSource & { type: NumericType; initial?: number }
type Input = Values['value']
export type FieldDescription = FieldSource & { schema: NumericType | StoredType; initial?: Input }
type Supply = { path: SourcePath; value: Input; owner: string }

function invalid(
  path: SourcePath,
  message: string,
  placement: SourcePath,
  definition: SourcePath,
): never {
  throw new CompositionError(path, message, 'component.input', 'compile', { placement, definition })
}

export function templatesOf(game: Game) {
  const templates = new Map(Object.entries(game.templates ?? {}))
  const graph = new Map<string, string[]>()
  for (const [id, layer] of templates) {
    graph.set(id, layer.bases ?? [])
    const names = new Set<string>()
    for (const [i, name] of layer.components.entries()) {
      const path = ['templates', id, 'components', i]
      if (!Object.hasOwn(game.types ?? {}, name))
        throw new CompositionError(path, '알 수 없는 컴포넌트 타입 ' + name)
      if (names.has(name)) throw new CompositionError(path, '중복 컴포넌트 ' + name)
      names.add(name)
    }
    for (const [i, base] of (layer.bases ?? []).entries())
      if (!templates.has(base))
        throw new CompositionError(['templates', id, 'bases', i], '알 수 없는 기반 ' + base)
  }
  try {
    executionOrder(graph)
  } catch (error) {
    if (error instanceof DependencyCycle)
      throw new CompositionError(['templates', error.cycle[0], 'bases'], error.message)
    throw error
  }
  return templates
}

type Base = { id: string; path: SourcePath; bases?: string[]; values?: Entity['values'] }

/** Postorder preserves declaration positions without recursively unfolding a
 * diamond. templatesOf checks the dependency graph once per game. */
function basesOf(templates: ReadonlyMap<string, Layer>, entity: Entity, placement: SourcePath) {
  const layers: Base[] = []
  const seen = new Set<string>()
  const stack = [
    { owner: { id: entity.id, path: placement, bases: entity.bases, values: entity.values }, next: 0 },
  ]
  while (stack.length) {
    const frame = stack.at(-1)!
    const { owner, next } = frame
    const id = owner.bases?.[next]
    if (id === undefined) {
      layers.push(owner)
      stack.pop()
      continue
    }
    frame.next++
    if (seen.has(id)) continue
    seen.add(id)
    const base = templates.get(id)
    if (!base) throw new CompositionError([...owner.path, 'bases', next], '알 수 없는 기반 ' + id)
    stack.push({
      owner: { id, path: ['templates', id], bases: base.bases, values: base.values },
      next: 0,
    })
  }
  return layers
}

/** Compare only final supplies of unrelated branches. Keep shadowed inputs
 * for validation and provenance even when an explicit local input wins. */
function checkSupplies(layers: Base[], inputs: Supply[], placement: SourcePath) {
  const last = inputs.at(-1)!
  if (last.path[0] === placement[0]) return
  const hidden = new Set<string>()
  const supplied = new Map(inputs.map((entry) => [entry.owner, entry]))
  for (let i = layers.length - 2; i >= 0; i--) {
    const { id, bases } = layers[i]
    const input = supplied.get(id)
    if (!hidden.has(id)) {
      if (!input) continue
      if (!sameData(input.value, last.value))
        throw new CompositionError(
          last.path,
          '서로 다른 기반 초기값을 직접 지정하세요.',
          'field.ambiguous',
          'compile',
          { previous: input.path, placement },
        )
    }
    for (const parent of bases ?? []) hidden.add(parent)
  }
}

/** Resolve only selected placements. A reusable base may still have missing inputs. */
export function placementOf(
  templates: ReadonlyMap<string, Layer>,
  entity: Entity,
  placement: SourcePath,
) {
  const layers = basesOf(templates, entity, placement)
  const inherited = new Map<string, Component>()
  const published = new Set(
    entity.components.filter((c) => c.kind === 'data' && c.port).map((c) => c.id),
  )
  const inheritedNames = new Set<string>()
  for (const { id, path } of layers) {
    if (path[0] === placement[0]) continue
    for (const name of templates.get(id)!.components) {
      if (entity.omit?.includes(name)) continue
      inheritedNames.add(name)
      if (!published.has(name)) inherited.set(name, { kind: 'data', id: name })
    }
  }
  const components = [...entity.components, ...inherited.values()]
  if (components.length > maxEntityComponents)
    throw new CompositionError(
      [...placement, 'components'],
      '컴포넌트 개수 한도를 초과했습니다.',
      'ecs.capacity',
    )
  const typed = new Set(components.filter((part) => part.kind === 'data').map((c) => c.id))
  for (const layer of layers)
    for (const id of Object.keys(layer.values ?? {}))
      if (!typed.has(id) && (layer.path[0] === placement[0] || !entity.omit?.includes(id)))
        throw new CompositionError(
          [...layer.path, 'values', id],
          '초기값을 받을 컴포넌트가 없습니다. ' + id,
        )
  function fieldsOf(component: string, schema: ValueType) {
    const fields: NumericField[] = []
    const stored: (FieldSource & { type: StoredType; value?: Input })[] = []
    const checks: { condition: Condition; path: SourcePath }[] = []
    const owners = new Set<string>()
    const contributors = entity.omit?.includes(component) ? layers.slice(-1) : layers
    const bases = contributors
      .filter((layer) => {
        const base = templates.get(layer.id)
        if (
          layer.path[0] === placement[0] ||
          base?.components.includes(component) ||
          base?.bases?.some((parent) => owners.has(parent)) ||
          Object.hasOwn(layer.values ?? {}, component)
        ) {
          owners.add(layer.id)
          return true
        }
        return false
      })
      .map((layer) => layer.id)
    const supplies = contributors.flatMap((layer) =>
      layer.values && Object.hasOwn(layer.values, component)
        ? [
            {
              owner: layer.id,
              path: [...layer.path, 'values', component],
              value: layer.values[component],
            },
          ]
        : [],
    )
    function visitField(type: ValueType, path: string[], definition: SourcePath, inputs: Supply[]) {
      const last = inputs.at(-1)
      if (type.type !== 'struct' && inputs.length > 1) checkSupplies(layers, inputs, placement)
      const fail = (message: string) => invalid(last?.path ?? definition, message, placement, definition)
      if (type.type === 'tag') {
        if (inputs.length) fail('태그에는 값을 지정할 수 없습니다.')
        return
      }
      if (type.type === 'struct') {
        type.constraints?.forEach((condition, i) =>
          checks.push({ condition, path: [...definition, 'constraints', i] }),
        )
        for (const entry of inputs) {
          const { value } = entry
          if (!value || typeof value !== 'object' || Array.isArray(value))
            invalid(entry.path, '구조체가 필요합니다.', placement, definition)
          for (const name of Object.keys(value))
            if (!Object.hasOwn(type.fields, name))
              invalid([...entry.path, name], '알 수 없는 필드 ' + name, placement, definition)
        }
        for (const name of Object.keys(type.fields).sort()) {
          const children = inputs.flatMap(({ path, value, owner }) =>
            value && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, name)
              ? [{ owner, path: [...path, name], value: value[name] }]
              : [],
          )
          visitField(type.fields[name], [...path, name], [...definition, 'fields', name], children)
        }
        return
      }
      const ref: Ref = { kind: 'ref', entity: entity.id, component, ...(path.length && { path }) }
      const origin = { ref, definition, placement, bases, inputs: inputs.map((input) => input.path) }
      if (!isNumeric(type)) {
        if (!last && !('default' in type && type.default !== undefined) && !type.optional)
          fail('필수 초기값이 없습니다. ' + keyOf(ref))
        stored.push({ ...origin, type, ...(last && { value: last.value }) })
        return
      }
      const initial = last ? last.value : type.default
      for (const input of inputs)
        if (typeof input.value !== 'number' || !validNumber(type, input.value))
          invalid(input.path, '필드 타입과 범위를 확인하세요. ' + keyOf(ref), placement, definition)
      if (type.computed !== undefined && last) fail('계산값에는 초기값을 지정할 수 없습니다.')
      if (type.computed === undefined && type.initialize === undefined && initial === undefined)
        fail('필수 초기값이 없습니다. ' + keyOf(ref))
      if (initial !== undefined && typeof initial !== 'number') fail('수치가 필요합니다. ' + keyOf(ref))
      fields.push({
        ...origin,
        type,
        ...(typeof initial === 'number' && { initial }),
      })
    }
    visitField(schema, [], ['types', component], supplies)
    return { fields, checks, stored }
  }
  return { components, fieldsOf, inheritedNames }
}

/** Every component of an entity, including those from its templates. */
export function componentsOf(game: Game, entity: Entity) {
  return placementOf(templatesOf(game), entity, ['entities', game.entities.indexOf(entity)]).components
}

/** Resolve an edit through the same field origins the compiler used. Each
 * changed document is linked once after all simultaneous edits. */
export function editInputs(
  game: Game,
  fields: Pick<ReadonlyMap<string, FieldDescription>, 'get'>,
  updates: InitialChange[],
) {
  const revised = structuredClone(game)
  const changed = new Map<string, number>()
  for (const [index, { target, template, value }] of updates.entries()) {
    const name = keyOf(target)
    const field = fields.get(name)
    const at = ['changes', index]
    if (!field) throw new CompositionError([...at, 'target'], '알 수 없는 필드 ' + name, 'field.path')
    if ('computed' in field.schema && field.schema.computed !== undefined)
      throw new CompositionError(
        field.definition,
        '계산값은 수정할 수 없습니다. ' + name,
        'field.readOnly',
      )
    const row = revised.entities[Number(field.placement[1])]
    const scalar = inRow(field.definition)
    if (template && (scalar || !field.bases.slice(0, -1).includes(template)))
      throw new CompositionError(
        [...at, 'template'],
        '사용하지 않는 기반입니다. ' + template,
        'field.template',
      )
    const scope = template ? 'templates.' + template : 'entities.' + target.entity
    const key = scope + '.' + columnOf(target)
    const previous = changed.get(key)
    if (previous !== undefined)
      throw new CompositionError(at, '같은 초기값을 두 번 지정했습니다.', 'field.duplicate', 'compile', {
        previous: ['changes', previous],
      })
    changed.set(key, index)
    if (scalar) {
      const component = row.components[Number(field.definition[3])]
      if (component.kind !== 'component' || typeof value !== 'number')
        throw new CompositionError([...at, 'value'], '수치가 필요합니다.', 'field.invalid')
      component.initial = value
      continue
    }
    const owner = template ? revised.templates![template] : row
    let inputs = (owner.values ??= {})
    let leaf = target.component
    for (const token of target.path ?? []) {
      if (!Object.hasOwn(inputs, leaf)) inputs[leaf] = {}
      const child = inputs[leaf]
      if (!child || Array.isArray(child) || typeof child !== 'object')
        throw new CompositionError([...at, 'target'], '구조체가 필요합니다.', 'field.path')
      inputs = child
      leaf = token
    }
    inputs[leaf] = value
  }
  return revised
}

/** Schema constraints reject. Numeric bounds, when declared on a scalar,
 * retain their separate saturation semantics in modifiers. */
export function validNumber(type: NumericType, value: number) {
  return (
    Number.isFinite(value) &&
    (type.type !== 'integer' || Number.isSafeInteger(value)) &&
    (type.min === undefined || value >= type.min) &&
    (type.exclusiveMin === undefined || value > type.exclusiveMin) &&
    (type.max === undefined || value <= type.max)
  )
}
export function checkNumberType(type: NumericType, at: SourcePath) {
  const suppliers = (['computed', 'initialize', 'default'] as const).filter(
    (key) => type[key] !== undefined,
  )
  if (suppliers.length > 1)
    throw new CompositionError(
      [...at, suppliers[1]],
      '필드 값 공급 규칙이 중복됩니다.',
      'field.duplicate',
      'compile',
      { previous: [...at, suppliers[0]] },
    )
  if (
    (type.min !== undefined && type.max !== undefined && type.min > type.max) ||
    (type.exclusiveMin !== undefined && type.max !== undefined && type.exclusiveMin >= type.max)
  )
    throw new CompositionError(at, '필드 범위에 값이 없습니다.', 'field.range')
  if (type.default !== undefined && !validNumber(type, type.default))
    throw new CompositionError([...at, 'default'], '기본값이 필드 타입을 위반합니다.', 'field.range')
}

export function isNumeric(type: ValueType): type is NumericType {
  return type.type === 'number' || type.type === 'integer'
}
