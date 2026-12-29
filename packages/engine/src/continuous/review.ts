import { z } from 'zod'
import { collection, compare, compile, execute, field, inputs, logic } from '../operation/index.js'
import { ensure, fields, type Values } from './branch.js'

function comparison() {
  const schema = {
    rows: z.array(z.strictObject({ key: z.string(), o: z.string(), s: z.string(), t: z.string() })),
  }
  const { rows } = inputs(schema)
  const different = (a: string, b: string) => logic.not(compare.equals(field(a), field(b)))
  const conflict = collection.filter(
    rows,
    logic.and(different('o', 's'), different('s', 't'), different('o', 't')),
  )
  const plan = compile(collection.map(conflict, field('key')), { inputs: schema })
  if (!plan.ok) throw new Error(plan.error.code)
  return plan.value
}
let cached: ReturnType<typeof comparison> | undefined
/** Compare stable, normalized field addresses. Missing fields and explicit null are distinct. */
export function compareEdits(o: Values, s: Values, t: Values, selection: readonly string[]) {
  const keys = [...new Set(selection)].sort()
  const encode = (obj: Values, k: string) => (Object.hasOwn(obj, k) ? JSON.stringify(obj[k]) : '')
  const rows = keys.map((key) => ({ key, o: encode(o, key), s: encode(s, key), t: encode(t, key) }))
  const result = execute((cached ??= comparison()), { inputs: { rows } })
  if (!result.ok) throw new Error(result.error.code)
  const conflicts = result.value as string[]
  const next = { ...t },
    writes: string[] = []
  for (const r of rows) {
    ensure(r.key.length > 0 && !(r.key in Object.prototype), 'field')
    if (r.o === r.s || r.t === r.s || r.o !== r.t) continue
    if (r.s === '') delete next[r.key]
    else next[r.key] = s[r.key]
    writes.push(r.key)
  }
  return { conflicts, writes, values: fields(next) }
}

/** Resolve permitted query members by stable address (including birth), and pin membership across reviews.
 * The host supplies authority independently of membership so deletions and revocations stay distinct. */
export function captureMembers<T>(
  query: () => Iterable<T>,
  address: (row: T) => string,
  permitted: (id: string) => boolean,
) {
  const resolve = () => [...new Set(Array.from(query(), address).filter(permitted))].sort()
  const initial = resolve()
  function read() {
    const frozen = initial.filter(permitted),
      current = resolve()
    return {
      frozen,
      current,
      added: current.filter((k) => !frozen.includes(k)),
      removed: frozen.filter((k) => !current.includes(k)),
    }
  }
  return Object.freeze({ read, pins: () => ({ members: JSON.stringify(read()) }) })
}
