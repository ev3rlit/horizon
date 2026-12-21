type Path = (string | number)[]
type Scalar = string | number | boolean | null
const defaultNodes = 250000
const defaultDepth = 64
type InvalidTree = {
  code: 'declaration.limit' | 'declaration.cycle' | 'declaration.value'
  path: Path
  message: string
}

// Preserve TypeError/RangeError for the original throwing API. The Result
// adapter reads structured information without parsing translated messages.
const violations = new WeakMap<object, InvalidTree>()
export function treeViolation(error: unknown) {
  return error && typeof error === 'object' ? violations.get(error) : undefined
}
function invalid(code: InvalidTree['code'], path: Path): never {
  const message =
    code === 'declaration.limit'
      ? '선언의 크기 또는 깊이 한도를 초과했습니다.'
      : code === 'declaration.cycle'
        ? '순환 참조가 있어 선언의 깊이를 계산할 수 없습니다.'
        : path.at(-1) === '__proto__'
          ? '선언에서 __proto__ 키를 사용할 수 없습니다.'
          : '직렬화 가능한 선언만 사용할 수 있습니다.'
  const error = code === 'declaration.value' ? new TypeError(message) : new RangeError(message)
  violations.set(error, { code, path: [...path], message })
  throw error
}

type Visitor = {
  scalar(value: Scalar, path: Path): void
  open(array: boolean, path: Path): void
  entry(key: string | number, index: number, path: Path): void
  close(array: boolean, count: number, path: Path): void
}

/** One traversal for validation and text export. Paths are borrowed for
 * synchronous callbacks. Shared values count once per occurrence. */
export function walkData(
  root: unknown,
  options: {
    nodes?: number
    depth?: number
    prefix?: Path
    // A game embedded in a world, or each row of a catalog, retains its
    // own limits while diagnostics keep the path in the enclosing file.
    independent?: (path: readonly (string | number)[]) => boolean
    // Rows of an explicit table share paths, depth and cycle detection but
    // have independent node budgets. Other arrays keep the document budget.
    table?: (path: readonly (string | number)[]) => boolean
    // A numeric schema can collect all non-finite fields in one report.
    numbers?: 'schema'
    visitor?: Visitor
    // Invoked only after this property and all of its children passed the
    // data checks. A consumer can stop before inspecting the next sibling.
    checked?: (value: unknown, path: readonly (string | number)[]) => void
  } = {},
) {
  const path = options.prefix?.slice() ?? []
  let maxDepth = path.length + (options.depth ?? defaultDepth)
  const { visitor, independent } = options
  const ancestors = new Set<object>()
  let remaining = options.nodes ?? defaultNodes
  function visit(value: unknown) {
    if (--remaining < 0 || path.length > maxDepth) invalid('declaration.limit', path)
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      typeof value === 'number'
    ) {
      if (typeof value === 'number' && options.numbers !== 'schema' && !Number.isFinite(value))
        invalid('declaration.value', path)
      visitor?.scalar(value, path)
      return
    }
    if (typeof value !== 'object') invalid('declaration.value', path)
    if (ancestors.has(value)) invalid('declaration.cycle', path)
    const array = Array.isArray(value)
    const prototype = Object.getPrototypeOf(value)
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null)
      invalid('declaration.value', path)
    // Refuse a sparse array with a forged large extent before enumerating
    // or passing the length to a schema that allocates a same-sized array.
    const table = array && options.table?.(path)
    if (array && value.length > remaining && (!table || !Object.hasOwn(value, value.length - 1)))
      invalid('declaration.limit', path)
    ancestors.add(value)
    visitor?.open(array, path)
    let count = 0
    for (const key of Reflect.ownKeys(value)) {
      if (array && key === 'length') continue
      if (typeof key !== 'string') invalid('declaration.value', path)
      if (array && key !== String(count))
        invalid('declaration.value', [...path, count < value.length ? count : key])
      const step = array ? count : key
      path.push(step)
      const property = Object.getOwnPropertyDescriptor(value, key)
      if (!property?.enumerable || !('value' in property) || key === '__proto__')
        invalid('declaration.value', path)
      visitor?.entry(step, count, path)
      count++
      if (table) {
        const nodes = remaining
        remaining = defaultNodes
        visit(property.value)
        remaining = nodes
      } else if (independent?.(path)) {
        const nodes = remaining,
          depth = maxDepth
        remaining = defaultNodes
        maxDepth = path.length + defaultDepth
        visit(property.value)
        remaining = nodes
        maxDepth = depth
      } else visit(property.value)
      options.checked?.(property.value, path)
      path.pop()
    }
    if (array && count !== value.length) invalid('declaration.value', [...path, count])
    visitor?.close(array, count, path)
    ancestors.delete(value)
  }
  visit(root)
  return remaining
}

export function checkTree(root: unknown, remaining = defaultNodes, maxDepth = defaultDepth) {
  walkData(root, { nodes: remaining, depth: maxDepth })
}

/** Only freeze detached data owned by the engine. */
export function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const item of Object.values(value)) freeze(item)
  }
  return value
}

/** Both values have passed plain-data validation. Key order is immaterial. */
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.hasOwn(b, k) && sameData(Reflect.get(a, k), Reflect.get(b, k)))
  )
}

export function member(input: unknown, key: string | number) {
  if (input && typeof input === 'object' && Object.hasOwn(input, key))
    return Reflect.get(input, key) as unknown
}
export function descend(input: unknown, path: Path) {
  for (const part of path) input = member(input, part)
  return input
}
