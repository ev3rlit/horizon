import { err, issue, ok, type Result } from '../result.js'

type Factory = {
  link: () => Result<unknown>
  execute?: (plan: unknown, context: unknown) => Result<unknown>
  compile?: (source: unknown) => Result<unknown>
}
type Variant = { revision: string; units: Record<string, Factory> }
// Only immutable plans are cached. A failed link never replaces the current revision.
export function deployment(variants: readonly Variant[]) {
  let current = variants[0]
  let linked = new Map<string, Result<unknown>>()
  const reject = (code: string, id: string) =>
    err(issue('bundle.' + code, { kind: 'rejection', path: [id] }))
  function link(id: string) {
    if (!Object.hasOwn(current.units, id)) return reject('unsupported', id)
    const previous = linked.get(id)
    if (previous) return previous
    const result = current.units[id].link()
    if (result.ok) linked.set(id, result)
    return result
  }
  function execute(id: string, context: unknown) {
    const plan = link(id)
    if (!plan.ok) return plan
    const run = current.units[id].execute
    return run ? run(plan.value, context) : reject('unsupported', id)
  }
  function compile(id: string, source: unknown) {
    if (!Object.hasOwn(current.units, id)) return reject('unsupported', id)
    return current.units[id].compile?.(source) ?? reject('unsupported', id)
  }
  function select(revision: string, base: string) {
    if (base !== current.revision) return reject('stale', base)
    const next = variants.find((v) => v.revision === revision)
    if (!next) return reject('unsupported', revision)
    if (next !== current) {
      const candidate = new Map<string, Result<unknown>>()
      for (const [id, unit] of Object.entries(next.units)) {
        const result = unit.link()
        if (!result.ok) return result
        candidate.set(id, result)
      }
      current = next
      linked = candidate
    }
    return ok(current.revision)
  }
  return Object.freeze({ link, execute, compile, select, revision: () => current.revision })
}
