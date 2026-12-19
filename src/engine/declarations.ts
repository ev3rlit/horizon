// Untrusted editor/agent input is data. Reject non-JSON values and bound the
// work before letting a recursive schema walk a document.
export function checkTree(root: unknown, remaining = 250000, maxDepth = 64) {
  function visit(value: unknown, depth: number) {
    if (--remaining < 0 || depth > maxDepth) throw new RangeError('선언의 크기 또는 깊이 한도를 초과했습니다.')
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      Number.isFinite(value)
    )
      return
    if (
      typeof value !== 'object' ||
      (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
    )
      throw new TypeError('직렬화 가능한 선언만 사용할 수 있습니다.')
    if (Object.hasOwn(value, '__proto__'))
      throw new TypeError('선언에서 __proto__ 키를 사용할 수 없습니다.')
    for (const item of Object.values(value)) visit(item, depth + 1)
  }
  visit(root, 0)
}

/** Only freeze detached data owned by the engine. */
export function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const item of Object.values(value)) freeze(item)
  }
  return value
}
