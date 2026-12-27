import { acceptsArgument } from '../../../engine/src/composition/argument'
import type { Trigger } from '../../../engine/src/composition/schema'
import { reject, type DocumentState } from '../model/edit'
import { resolveBinding } from './interaction'
import type { PanelDefinition, Mapping } from './definition'
import { fieldInfo, linkedGame, readField, rowsOf } from './controls'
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
