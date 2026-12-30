import { freeze, sameData } from '../declarations.js'
import { clockSchema } from '../worlds/definition.js'
import { EngineFault, issue, schemaIssue, type SourcePath } from '../result.js'
import { check, invalid } from './data.js'
import { changeSchema, stateSchema, type Change } from './schema.js'
import type { Desired } from './compiler.js'
import { current, type Live, type Session } from './state.js'

/** Managed edits have no game, system or scene dependencies. Parse just the
 * touched policies and reuse all linked plans and unedited declaration nodes. */
export function apply(session: Session, source: Change) {
  const live = current(session)
  const { next, edits } = planChanges(live, source)
  return live.commit(next, edits)
}

export function planChanges(live: Pick<Live, 'ir' | 'revision' | 'initial'>, source: Change) {
  check(source)
  const change = changeSchema.parse(source)
  const before = live.ir.instances
  const candidates = new Map<string, Desired>()
  const touched = new Set<string>()
  function get(id: string, path: SourcePath = ['target', 'id']) {
    if (!Object.hasOwn(before, id)) invalid('instance', path, id)
    return candidates.get(id) ?? before[id]
  }
  function edit(id: string, state: Desired['state'], clock: Desired['clock']) {
    touched.add(id)
    candidates.set(id, freeze({ ...get(id), state, clock }))
  }
  if ('kind' in change) {
    const {
      target: { id, generation },
      state,
      clock,
    } = change
    const item = get(id)
    if (generation !== undefined && live.initial.get(id)?.generation !== generation)
      invalid('stale', ['target', 'generation'], id)
    if (!state && !Object.keys(clock ?? {}).length) invalid('empty', [])
    edit(id, state ?? item.state, { ...item.clock, ...clock })
  } else {
    if (change.baseRevision !== live.revision)
      throw new EngineFault(
        issue('runtime.revision', {
          kind: 'rejection',
          path: ['baseRevision'],
          context: { committed: false, current: live.revision, base: change.baseRevision },
        }),
      )
    for (const [index, patch] of change.patch.entries()) {
      const [, , id, key, part] = patch.path.split('/')
      const item = get(id, ['patch', index, 'path'])
      const value =
        key === 'state' ? item.state : part ? item.clock[part as keyof typeof item.clock] : item.clock
      if (patch.op === 'test') {
        if (!sameData(value, patch.value)) invalid('test', ['patch', index, 'value'], id)
        continue
      }
      const path: SourcePath = ['patch', index, 'value']
      if (key === 'state') {
        const state = stateSchema.safeParse(patch.value)
        if (!state.success) throw new EngineFault(schemaIssue(state.error, path))
        edit(id, state.data, item.clock)
      } else {
        const clock = clockSchema.safeParse(part ? { ...item.clock, [part]: patch.value } : patch.value)
        if (!clock.success) {
          const problem = schemaIssue(clock.error, path)
          throw new EngineFault({ ...problem, path: part ? path : problem.path })
        }
        edit(id, item.state, clock.data)
      }
    }
  }
  let instances: Record<string, Desired> | undefined
  for (const [id, next] of candidates) {
    if (sameData(before[id], next)) continue
    instances ??= { ...before }
    instances[id] = next
  }
  // Explicitly requesting the current desired state also repairs drift caused
  // by a one-shot pause. A test-only patch never triggers reconciliation.
  const next = instances ?? before
  return { next, edits: [...touched].map((id) => next[id]) }
}
