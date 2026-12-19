import { commandSchema, identifier, reject } from './protocol.js'

// Bound work before recursive argument schemas. Commands have the same tree
// budget as regular declarations, independently of a host's byte limit.
const maxNodes = 250_000
const maxDepth = 64

export function requestIdOf(raw: unknown) {
  if (raw === null || typeof raw !== 'object') return null
  const field = Object.getOwnPropertyDescriptor(raw, 'requestId')
  if (!field?.enumerable || !('value' in field)) return null
  const id = identifier.safeParse(field.value)
  return id.success ? id.data : null
}

export function parseCommand(raw: unknown) {
  const active = new Set<object>()
  const path: (string | number)[] = []
  let remaining = maxNodes
  function invalid(): never {
    reject('command.data', path, '명령은 자체 데이터 속성으로 이루어진 JSON 값만 허용합니다.')
  }
  function limit(): never {
    reject('command.limit', path, '명령의 크기 또는 깊이 한도를 초과했습니다.', { maxNodes, maxDepth })
  }
  // Read descriptors first. Property access or JSON.stringify could otherwise
  // execute a getter, coerce an unsupported value or silently omit it.
  function visit(value: unknown): void {
    if (--remaining < 0 || path.length > maxDepth) limit()
    if (
      value === null ||
      typeof value === 'boolean' ||
      typeof value === 'string' ||
      Number.isFinite(value)
    )
      return
    if (typeof value !== 'object' || active.has(value)) invalid()
    const array = Array.isArray(value)
    const proto = Object.getPrototypeOf(value)
    if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) invalid()
    if (array && value.length > remaining) limit()
    const keys = Reflect.ownKeys(value)
    if (array && keys.length !== value.length + 1) invalid()
    active.add(value)
    for (const [index, key] of keys.entries()) {
      if (typeof key !== 'string') invalid()
      if (array && key === 'length') continue
      if (array && String(index) !== key) invalid()
      path.push(array ? index : key)
      const field = Object.getOwnPropertyDescriptor(value, key)
      if (key === '__proto__' || !field?.enumerable || !('value' in field)) invalid()
      visit(field.value)
      path.pop()
    }
    active.delete(value)
  }
  visit(raw)
  return commandSchema.parse(raw)
}
