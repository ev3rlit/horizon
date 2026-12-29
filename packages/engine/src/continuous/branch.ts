import { checkTree, sameData } from '../declarations.js'

export type Scalar = number | string | boolean | null
export type Values = Readonly<Record<string, Scalar>>
export type Version = Readonly<{ revision: number; values: Values }>
export type Patch = { set?: Values; remove?: readonly string[] }

export function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error('authoring.' + message)
}

export function fields(values: Values): Values {
  checkTree(values)
  ensure(values && typeof values === 'object' && !Array.isArray(values), 'values')
  for (const [key, v] of Object.entries(values)) {
    ensure(
      key.length > 0 &&
        !(key in Object.prototype) &&
        (v === null || ['number', 'boolean', 'string'].includes(typeof v)),
      'field',
    )
  }
  return Object.freeze({ ...values })
}

export function change(before: Values, patch: Patch): Values {
  const result = { ...before, ...fields(patch.set ?? {}) }
  for (const key of patch.remove ?? []) {
    ensure(Object.hasOwn(result, key) && !Object.hasOwn(patch.set ?? {}, key), 'remove')
    delete result[key]
  }
  return Object.freeze(result)
}

export function different(a: Values, b: Values) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort()
}

export function version(revision: number, values: Values): Version {
  return Object.freeze({ revision, values })
}

export type EditOptions = {
  validate?: (values: Values, previous: Values, mode: 'edit' | 'undo' | 'redo') => string | undefined
  history?: number
  writable?: (key: string) => boolean
}

/** An independent revision stream. Only the creating owner knows its ancestry. */
export function openBranch(id: string, base: Version, options: EditOptions = {}, release?: () => void) {
  let head = version(0, base.values)
  let cursor = 0,
    disposed = false,
    job = 0
  const limit = options.history ?? 256
  const history = [head.values]
  const revisions = [head]
  const read = () => {
    ensure(!disposed, 'closed')
    return head
  }
  function publish(values: Values) {
    ++job
    head = version(head.revision + 1, values)
    revisions.push(head)
    if (revisions.length > limit + 1) revisions.shift()
    return head
  }
  function validate(values: Values, previous: Values, mode: 'edit' | 'undo' | 'redo' = 'edit') {
    if (options.writable)
      for (const k of different(values, previous)) ensure(options.writable(k), 'denied')
    const reason = options.validate?.(values, previous, mode)
    if (reason) throw new Error(reason)
  }
  function batch(patches: readonly Patch[], expected = read().revision, guard?: () => void) {
    const start = read()
    const prior = revisions.find((r) => r.revision === expected)
    ensure(prior, 'stale')
    let candidate = start.values
    const edits: Values[] = []
    for (const patch of patches) {
      if (prior !== start) {
        const wanted = change(prior.values, patch)
        for (const k of [...Object.keys(patch.set ?? {}), ...(patch.remove ?? [])])
          ensure(start.values[k] === prior.values[k] || start.values[k] === wanted[k], 'conflict')
      }
      const next = change(candidate, patch)
      if (!sameData(candidate, next)) {
        validate(next, candidate)
        edits.push(next)
        candidate = next
      }
    }
    guard?.()
    ensure(start === read(), 'stale')
    if (!edits.length) return start
    history.length = cursor + 1
    for (const edit of edits) history.push(edit)
    if (history.length > limit + 1) history.splice(0, history.length - limit - 1)
    cursor = history.length - 1
    return publish(candidate)
  }
  function move(by: number, guard?: () => void) {
    const start = read(),
      next = history[cursor + by]
    ensure(next, 'history')
    validate(next, start.values, by < 0 ? 'undo' : 'redo')
    guard?.()
    ensure(read() === start, 'stale')
    cursor += by
    return publish(next)
  }
  return Object.freeze({
    id,
    base,
    read,
    batch,
    edit: (set: Values, expected?: number) => batch([{ set }], expected),
    undo: (guard?: () => void) => move(-1, guard),
    redo: (guard?: () => void) => move(1, guard),
    async preview<T>(
      patch: Patch,
      evaluate: (values: Values) => Promise<T>,
      discard: (value: T) => void,
    ) {
      const current = read(),
        serial = ++job
      const next = change(current.values, patch)
      validate(next, current.values)
      const value = await evaluate(next)
      if (job !== serial || head !== current || disposed) {
        discard(value)
        return
      }
      return value
    },
    cancel() {
      ++job
    },
    close() {
      if (!disposed) {
        disposed = true
        ++job
        revisions.length = history.length = 0
        release?.()
      }
    },
  })
}
export type AuthoringBranch = ReturnType<typeof openBranch>

/** A placement may inherit a scalar argument or pin its own override. */
export function resolveBindings(values: Values, bindings: Readonly<Record<string, string>>) {
  const result = { ...values }
  for (const [target, source] of Object.entries(bindings)) {
    ensure(Object.hasOwn(values, source) && !(target in Object.prototype), 'binding')
    if (!Object.hasOwn(values, target)) result[target] = values[source]
  }
  return fields(result)
}
