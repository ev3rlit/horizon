import { checkTree } from '../declarations.js'
import { id } from '../identifier.js'
import { handlerIndex } from '../composition/reason.js'
import { errorCode, errorKind, type ErrorSelector, type SourcePath } from '../result.js'
import { descend } from './suggest.js'

type Origin = { name: string; path: SourcePath }
const selectorKind = errorKind.optional()
function selectors(items: unknown[]): ErrorSelector[] {
  return items.map((item) => {
    const code = descend(item, ['code'])
    const kind = selectorKind.safeParse(descend(item, ['kind']))
    // An unfinished selector cannot capture an earlier reason. Preserve
    // its index so that following handlers retain their source positions.
    return typeof code === 'string' && kind.success ? { code, kind: kind.data } : { code: '' }
  })
}

/** Find authored origins even in a half-written buffer. No feature, algebra
 * primitive, predicate or reactive rule is evaluated. A handler may also run
 * after a computed fault, so its own authored failures can escape outward. */
export function recoveryLinks(root: unknown, path: SourcePath, game: SourcePath) {
  const armAt = path.lastIndexOf('handlers')
  const arm = path[armAt + 1]
  if (armAt < 0 || typeof arm !== 'number' || path.includes('options')) return
  const field = path.at(-1)
  const editingCode = field === 'code' && path.length === armAt + 3
  const editingValue =
    field === 'id' &&
    path[armAt + 2] === 'effects' &&
    descend(root, [...path.slice(0, -1), 'kind']) === 'reported'
  if (!editingCode && !editingValue) return
  const inside = path.slice(game.length)
  if (
    !game.every((part, i) => path[i] === part) ||
    !['entities', 'systems'].includes(String(inside[0])) ||
    inside[2] !== 'rules' ||
    inside[4] !== 'effects'
  )
    return
  const base = path.slice(0, armAt)
  const target = descend(root, base)
  if (descend(target, ['kind']) !== 'recover') return
  const arms = descend(target, ['handlers'])
  if (!Array.isArray(arms) || arm >= arms.length) return
  checkTree(target)
  const available = selectors(arms)
  const earlier = available.slice(0, arm)
  const kind = descend(arms, [arm, 'kind'])
  const matches: Origin[] = []
  function visit(block: unknown, source: SourcePath, caught: ErrorSelector[][]) {
    const effects = descend(block, ['effects'])
    if (!Array.isArray(effects)) return
    for (const [i, op] of effects.entries()) {
      const at = [...source, 'effects', i]
      const tag = descend(op, ['kind'])
      if (tag === 'reject' || tag === 'ensure' || tag === 'fail') {
        const name = errorCode.safeParse(descend(op, ['code']))
        if (!name.success) continue
        const error: Required<ErrorSelector> = {
          code: name.data,
          kind: tag === 'fail' ? 'failure' : 'rejection',
        }
        if (caught.some((list) => handlerIndex(error, list) >= 0)) continue
        if (editingCode) {
          if ((kind === undefined || kind === error.kind) && handlerIndex(error, earlier) < 0)
            matches.push({ name: error.code, path: [...at, 'code'] })
        } else if (handlerIndex(error, available) === arm) {
          const details = descend(op, ['details'])
          if (Array.isArray(details))
            for (const [n, detail] of details.entries()) {
              const key = id.safeParse(descend(detail, ['id']))
              if (key.success) matches.push({ name: key.data, path: [...at, 'details', n, 'id'] })
            }
        }
      } else if (tag === 'recover') {
        const handlers = descend(op, ['handlers'])
        const inner = Array.isArray(handlers) ? handlers : []
        visit(op, at, [...caught, selectors(inner)])
        for (const [n, handler] of inner.entries()) visit(handler, [...at, 'handlers', n], caught)
      } else if (
        tag === 'withValue' ||
        tag === 'guard' ||
        tag === 'chance' ||
        tag === 'atomic' ||
        tag === 'parallel' ||
        tag === 'sequence'
      ) {
        visit(op, at, caught)
      }
    }
  }
  visit(target, base, [])
  return matches
}
