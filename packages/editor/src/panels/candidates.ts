import { columnOf, isNumeric } from '../../../../src/engine/composition/model'
import { acceptsArgument } from '../../../../src/engine/composition/argument'
import type { Trigger } from '../../../../src/engine/composition/schema'
import { fields, reject, type DocumentState } from '../model/edit'
import { parameters } from '../model/parameters'
import { resolveBinding } from './interaction'
import type { PanelDefinition, Mapping } from './definition'
import {
  bindingName,
  fieldInfo,
  linkedGame,
  readField,
  rowsOf,
  type Control,
  type Binding,
} from './controls'
import { needsEntity } from './composer'

type Action = Extract<Trigger, { kind: 'event' }>
const events = new WeakMap<DocumentState, Map<string, Map<string, Action>>>()
export function eventsFor(game: DocumentState, target: string) {
  const score = game.world.simulation
  if (!score) return []
  let cache = events.get(game)
  if (!cache) {
    cache = new Map()
    for (const rule of linkedGame(game)!.graph.rules) {
      const trigger = rule.trigger
      if (trigger.kind !== 'event') continue
      const list = cache.get(rule.entity) ?? new Map<string, Action>()
      list.set(trigger.name, trigger)
      cache.set(rule.entity, list)
    }
    events.set(game, cache)
  }
  return [...(cache.get(target)?.values() ?? [])]
}
export function choices(
  game: DocumentState,
  entity: string,
  source: Binding['source'],
  kind: Control['kind'],
) {
  switch (source) {
    case 'initial':
    case 'computed':
    case 'runtime':
      return (linkedGame(game)?.fields(entity) ?? [])
        .filter(({ schema }) => {
          const computed = isNumeric(schema) && schema.computed !== undefined
          if (source !== 'runtime' && (source === 'computed') !== computed) return false
          return (
            kind === 'value' ||
            (kind === 'toggle'
              ? schema.type === 'boolean'
              : kind === 'select' || kind === 'text'
                ? !isNumeric(schema) && schema.type !== 'boolean'
                : isNumeric(schema))
          )
        })
        .map((c) => columnOf(c.ref))
    case 'event':
      return eventsFor(game, entity).map((t) => t.name)
    case 'parameter':
      return Object.entries(parameters)
        .filter(
          ([, p]) => kind === 'value' || (kind === 'text' || kind === 'select') === (p.type === 'color'),
        )
        .map(([n]) => n)
    case 'feature':
      return Object.keys(fields)
    default:
      return []
  }
}
export function bindSource(
  source: Binding['source'],
  row: Control,
  game: DocumentState,
  entity: string,
  inputs: string[],
  selection?: string,
): Binding {
  const input = inputs.includes(row.binding?.input ?? '') ? row.binding?.input : inputs[0]
  const fields = choices(game, entity, source, row.kind)
  const requested = selection ?? bindingName(row.binding)
  const model = ['initial', 'computed', 'runtime'].includes(source)
  const field =
    source === 'property'
      ? row.id
      : (fields.find((k) => k === requested) ?? (model && fields.length !== 1 ? undefined : fields[0]))
  const [component, ...path] = field?.split('.') ?? []
  const event = source === 'event' && eventsFor(game, entity).find((e) => e.name === field)
  return {
    source,
    ...(field && (model ? { component, ...(path.length && { path }) } : { field })),
    ...(needsEntity(source) && input && { input }),
    ...(event && {
      payload: event.fields
        ? Object.fromEntries(
            event.fields.map((f) => [f.id, Math.max(f.input.min, Math.min(1, f.input.max))]),
          )
        : 1,
    }),
  }
}
export function validateExample(
  game: DocumentState,
  entity: string,
  panel: PanelDefinition,
  input?: string,
  mappings?: Mapping[],
) {
  if (!entity) return
  for (const { item: row } of rowsOf(panel).rows) {
    if (!row.binding || !needsEntity(row.binding.source) || (input && row.binding.input !== input))
      continue
    const b = resolveBinding({ mappings }, panel, row.binding)
    if (b.source === 'event') {
      const event = eventsFor(game, entity).find((e) => e.name === b.field)
      if (!event)
        reject(
          'composer.event',
          [row.id, 'event'],
          '선택한 엔티티에 해당 이벤트가 없습니다. ' + entity + ' · ' + b.field,
        )
      const value = b.payload ?? 1
      if (
        event.fields
          ? typeof value !== 'object' ||
            Object.keys(value).length !== event.fields.length ||
            event.fields.some(
              (f) => !Object.hasOwn(value, f.id) || !acceptsArgument(f.input, value[f.id]),
            )
          : typeof value !== 'number'
      )
        reject('composer.argument', [row.id, 'payload'], '이벤트 입력의 이름과 허용 범위를 확인하세요.')
      continue
    }
    const info = fieldInfo(game, b, entity, () => 0)
    readField(row, info)
  }
}
