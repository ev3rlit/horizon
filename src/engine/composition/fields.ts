import { freeze, walkData } from '../declarations.js'
import { canonical } from '../interval.js'
import { asIssue, EngineFault, issue, type SourcePath } from '../result.js'
import { acceptsArgument } from './argument.js'
import { CompositionError } from './calculation.js'
import type { ChangeTrigger, EventField, EventValue, Trigger } from './schema.js'

export type Fields = readonly EventField[] | undefined
/** Synthetic records carry bounded, effective column values. Subtraction
 * would overflow for some finite extrema, so retain the two operands. */
export const changeFields = freeze<EventField[]>(
  ['before', 'after'].map((id) => ({
    kind: 'field',
    id,
    input: { kind: 'number', min: -Number.MAX_VALUE, max: Number.MAX_VALUE },
  })),
)
export function matchesChange(direction: ChangeTrigger['direction'], before: number, after: number) {
  if (direction === 'increase') return after > before
  if (direction === 'decrease') return after < before
  return before !== after
}
export type EventRoutes = {
  accepts(event: string, entity?: string): boolean
  missingComponents?(event: string, target: string): string[]
  fieldsFor(event: string): Fields
  requiresTarget(event: string): boolean
}

/** Hosts that bind an event without dispatching it use the same diagnostic as live input. */
export function missingTarget(
  routes: Pick<EventRoutes, 'requiresTarget'>,
  event: string,
  entity?: string,
  source?: SourcePath,
) {
  if (entity === undefined && routes.requiresTarget(event))
    return issue('input.targetRequired', {
      kind: 'rejection',
      phase: source ? 'compile' : 'runtime',
      path: [...(source ?? []), 'entity'],
      context: { event, committed: false },
      message: '이 이벤트를 받을 개체를 지정하세요. ' + event,
    })
}

export function indexFields(fields: readonly EventField[]) {
  const byName = new Map<string, EventField['input']>()
  for (const [index, { id, input }] of fields.entries()) {
    if (byName.has(id)) return { index, key: 'id' as const, id }
    if (input.min > input.max) return { index, key: 'input' as const, id }
    byName.set(id, input)
  }
  return { byName }
}

/** Each event name has one addressing and payload contract, even for systems
 * that have no recipients yet. Compare fields by name, independently of order. */
export function eventContracts() {
  const known = new Map<string, { fields?: Map<string, EventField['input']>; target?: 'required' }>()
  return (trigger: Trigger, source: SourcePath) => {
    if (trigger.kind !== 'event') return
    const { name, fields } = trigger
    const checked = fields && indexFields(fields)
    if (checked?.key) {
      const repeated = checked.key === 'id'
      throw new CompositionError(
        [...source, 'trigger', 'fields', checked.index, checked.key],
        (repeated ? '중복된 입력 필드 ' : '입력 범위의 최솟값이 최댓값을 초과합니다. ') + checked.id,
        repeated ? 'input.duplicateField' : 'input.range',
      )
    }
    const byName = checked?.byName
    const contract = known.get(name)
    if (!contract) {
      known.set(name, { fields: byName, target: trigger.target })
      return
    }
    if (contract.target !== trigger.target)
      throw new CompositionError(
        [...source, 'trigger', 'target'],
        '같은 이벤트에서 대상 지정 여부가 다릅니다. ' + name,
        'input.contract',
      )
    const original = contract.fields
    if (
      original?.size !== byName?.size ||
      fields?.some(({ id, input }) => {
        const other = original?.get(id)
        return !other || other.kind !== input.kind || other.min !== input.min || other.max !== input.max
      })
    )
      throw new CompositionError(
        [...source, 'trigger'],
        '같은 이벤트의 입력 필드 또는 범위가 다릅니다. ' + name,
        'input.contract',
      )
  }
}

/** Input was already checked for plain data. Return a source-relative
 * location so a scenario, snapshot or replay can keep its own coordinates. */
export function invalidValue(fields: Fields, value: EventValue = 1): [] | [string] | undefined {
  if (!fields) return Number.isFinite(value) ? undefined : []
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  for (const field of fields)
    if (
      !Object.hasOwn(value, field.id) ||
      value[field.id] === undefined ||
      !acceptsArgument(field.input, value[field.id])
    )
      return [field.id]
  const keys = Object.keys(value)
  if (keys.length !== fields.length)
    for (const key of keys) if (!fields.some((field) => field.id === key)) return [key]
}

export function checkValue(
  fields: Fields,
  value: EventValue | undefined,
  event: string,
  entity?: string,
  path?: SourcePath,
) {
  const invalid = invalidValue(fields, value)
  if (invalid === undefined) return
  throw new EngineFault(
    issue(invalid.length ? 'input.field' : 'input.value', {
      kind: 'rejection',
      phase: path ? 'compile' : 'runtime',
      path: [...(path ?? []), 'value', ...invalid],
      context: { event, ...(entity !== undefined && { entity }), committed: false },
      message: invalid.length
        ? '필수 입력 필드와 선언한 범위를 확인하세요. ' + invalid[0]
        : fields
          ? '필드가 지정된 입력이 필요합니다. ' + event
          : '유한한 숫자가 필요합니다. ' + event,
    }),
  )
}

/** A pending action must never retain or freeze the caller's record.
 * Inspect descriptors before reading a single value, including extra keys. */
export function captureValue(
  fields: Fields,
  value: EventValue,
  event: string,
  entity?: string,
): EventValue {
  if (fields && value && typeof value === 'object') {
    try {
      walkData(value, { prefix: ['value'], nodes: 33, depth: 1, numbers: 'schema' })
    } catch (error) {
      const cause = asIssue(error, 'validation', 'input.invalid')
      throw new EngineFault({ ...cause, kind: 'rejection', context: { event, committed: false } })
    }
  }
  checkValue(fields, value, event, entity)
  if (typeof value === 'number') return canonical(value)
  const copy = { ...value }
  for (const { id } of fields ?? []) copy[id] = canonical(copy[id])
  return Object.freeze(copy)
}
