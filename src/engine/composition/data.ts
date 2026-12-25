import { freeze, sameData } from '../declarations.js'
import type { Catalogs } from '../game-data/catalog.js'
import type { SourcePath } from '../result.js'
import { CompositionError } from './calculation.js'
import { checkNumberType, keyOf, validNumber } from './model.js'
import type { DataValue, StoredChange, ValueType } from './schema.js'
import type { Layout } from './plan.js'
import type { Members } from './tables.js'
import type { StructuralChange } from './structure.js'

export type DataScope = {
  entities: Members<string>
  members: Members<string>
  catalog?: Catalogs
}

/** Keep only live differences from the plan. A structural change can invalidate
 * an unchanged reference, so validate survivors against the new membership. */
export function storedValues(
  layout: Layout,
  updates: readonly StoredChange[] | readonly StructuralChange[],
  previous?: ReadonlyMap<string, StoredChange>,
  retained?: (key: string) => boolean,
) {
  const result = new Map<string, StoredChange>()
  const seen = new Set<string>()
  function apply({ target, value }: StoredChange, path: SourcePath) {
    const key = keyOf(target)
    const field = layout.stored.get(key)
    if (!field || field.type.immutable || seen.has(key))
      throw new CompositionError(
        [...path, 'target'],
        '저장 필드를 한 번만 지정하세요. ' + key,
        !field ? 'field.storage' : field.type.immutable ? 'field.immutable' : 'field.duplicate',
        previous ? 'runtime' : 'validation',
      )
    seen.add(key)
    const checked = checkedData(layout.dataScope, field.type, value, [...path, 'value'])
    if (checked !== undefined && (field.value === undefined || !sameData(checked, field.value)))
      result.set(key, { target, value: checked })
  }
  for (const [i, update] of updates.entries()) {
    if ('kind' in update && update.kind !== 'store') continue
    apply(update, [previous ? 'changes' : 'data', i])
  }
  if (previous && retained)
    for (const [key, change] of previous)
      if (retained(key) && !seen.has(key)) apply(change, ['data', key])
  return result
}
export function object(value: DataValue | undefined): value is Record<string, DataValue> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Validate the definition even if no selected row needs its default or
 * a collection currently has no elements. Expressions belong to ECS fields. */
export function checkType(
  scope: DataScope,
  type: ValueType,
  path: SourcePath,
  location: 'component' | 'field' | 'data' = 'component',
) {
  function invalid(message: string, key?: string): never {
    throw new CompositionError(key ? [...path, key] : path, message, 'field.invalid')
  }
  switch (type.type) {
    case 'tag':
      if (location !== 'component') invalid('태그는 컴포넌트에서만 사용할 수 있습니다.')
      return
    case 'struct':
      if (location === 'data' && type.constraints?.length)
        invalid('컴포넌트에 제약을 선언하세요.', 'constraints')
      for (const [name, child] of Object.entries(type.fields))
        checkType(scope, child, [...path, 'fields', name], location === 'data' ? 'data' : 'field')
      return
    case 'number':
    case 'integer':
      checkNumberType(type, path)
      if (location === 'data' && (type.computed !== undefined || type.initialize !== undefined))
        invalid('계산식은 컴포넌트 필드에 선언하세요.')
      return
    case 'array':
      checkType(scope, type.element, [...path, 'element'], 'data')
      if (
        type.uniqueBy &&
        (type.element.type !== 'struct' || !Object.hasOwn(type.element.fields, type.uniqueBy))
      )
        invalid('배열 원소의 키가 없습니다.', 'uniqueBy')
      break
    case 'map':
      checkType(scope, type.key, [...path, 'key'], 'data')
      checkType(scope, type.value, [...path, 'value'], 'data')
      break
    case 'enum':
      if (new Set(type.choices).size !== type.choices.length) invalid('열거값이 중복됩니다.', 'choices')
      break
  }
  if ('default' in type && type.default !== undefined)
    checkedData(scope, type, type.default, [...path, 'default'])
}

/** One value contract for relation attributes, collection elements and
 * non-numeric fields. All returned containers are detached and read-only. */
export function checkedData(
  scope: DataScope,
  type: ValueType,
  given: DataValue | undefined,
  path: SourcePath,
): DataValue | undefined {
  const value = given === undefined && 'default' in type ? type.default : given
  function fail(message: string, at: SourcePath = path): never {
    throw new CompositionError(at, message, 'field.invalid')
  }
  if (value === undefined && 'optional' in type && type.optional) return
  if (value === null && 'nullable' in type && type.nullable) return null
  switch (type.type) {
    case 'tag':
      return fail('태그는 컴포넌트에서만 사용할 수 있습니다.')
    case 'number':
    case 'integer':
      return typeof value === 'number' && validNumber(type, value)
        ? value
        : fail('수치 범위가 잘못되었습니다.')
    case 'boolean':
      return typeof value === 'boolean' ? value : fail('불리언이 필요합니다.')
    case 'string':
      return typeof value === 'string' && value.length >= (type.minLength ?? 0)
        ? value
        : fail('문자열과 길이를 확인하세요.')
    case 'enum':
      return typeof value === 'string' && type.choices.includes(value)
        ? value
        : fail('열거값을 확인하세요.')
    case 'entity':
      return typeof value === 'string' &&
        scope.entities.has(value) &&
        type.requires.every((id) => scope.members.has(value + '.' + id))
        ? value
        : fail('개체 참조가 유효하지 않습니다.')
    case 'asset': {
      if (typeof value !== 'string' || scope.catalog?.schemaVersion !== type.version)
        return fail('카탈로그 버전과 키를 확인하세요.')
      if (
        !scope.catalog.collections.includes(type.collection) ||
        !scope.catalog.collection(type.collection).tryGet(value)
      )
        return fail('카탈로그 항목이 없습니다.')
      return value
    }
    case 'struct': {
      if (!object(value) || type.constraints?.length)
        return fail('값 구조 또는 지원하지 않는 중첩 제약입니다.')
      return checkedRecord(scope, type.fields, value, path)
    }
    case 'array':
    case 'map': {
      if (!Array.isArray(value) || value.length > (type.maxLength ?? Number.MAX_SAFE_INTEGER))
        return fail('컬렉션 길이를 확인하세요.')
      const keys = new Set<DataValue>()
      const values: DataValue[] = []
      const result = value.map((item, i) => {
        const at = [...path, i]
        if (type.type === 'array') {
          const element = checkedData(scope, type.element, item, at)
          if (element === undefined) return fail('누락된 배열 원소입니다.', at)
          if (type.uniqueBy) {
            const key =
              object(element) && Object.hasOwn(element, type.uniqueBy)
                ? element[type.uniqueBy]
                : undefined
            if (key == null || typeof key === 'object' || keys.has(key))
              return fail('중복 또는 누락된 키입니다.', at)
            keys.add(key)
          }
          return element
        }
        if (!Array.isArray(item) || item.length !== 2)
          return fail('맵에는 키와 값의 쌍이 필요합니다.', at)
        const key = checkedData(scope, type.key, item[0], [...at, 0])
        if (key === undefined || keys.has(key)) return fail('맵의 키가 중복됩니다.', [...at, 0])
        keys.add(key)
        const entry = checkedData(scope, type.value, item[1], [...at, 1])
        if (
          entry === undefined ||
          (type.uniqueValues && values.some((previous) => sameData(previous, entry)))
        )
          return fail('맵의 값이 누락되거나 중복됩니다.', [...at, 1])
        values.push(entry)
        return [key, entry]
      })
      if (type.type === 'map') {
        const key = (entry: DataValue) => (entry as (string | number)[])[0]
        result.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0))
      }
      return freeze(result)
    }
  }
}

export function checkedRecord(
  scope: DataScope,
  fields: Record<string, ValueType>,
  inputs: Record<string, DataValue>,
  path: SourcePath,
) {
  const result: Record<string, DataValue> = {}
  for (const name of Object.keys(inputs))
    if (!Object.hasOwn(fields, name))
      throw new CompositionError([...path, name], '알 수 없는 필드 ' + name)
  for (const [name, type] of Object.entries(fields)) {
    const value = checkedData(scope, type, Object.hasOwn(inputs, name) ? inputs[name] : undefined, [
      ...path,
      name,
    ])
    if (value !== undefined) result[name] = value
  }
  return freeze(result)
}
