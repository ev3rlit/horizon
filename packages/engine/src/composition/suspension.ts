import type { SourcePath } from '../result.js'
import type { Action, Instruction } from './plan.js'
import type { Done, Recovery } from './continuation.js'
import { handlerIndex } from './reason.js'

type Boundary = Extract<Instruction, { kind: 'recover' | 'parallel' | 'withValue' }>
type Scope = { op: Boundary; arm: number; outer?: Scope; owner?: Instruction }
type Site = { op: Instruction; owner?: Instruction; scope?: Scope }

export function sourceOf(done: Done) {
  while (done.kind === 'join') done = done.next
  if (done.kind === 'branch') {
    const { action, payload, op } = done.group
    return { action, payload, op: op.body[done.index], scope: done }
  }
  return {
    action: done.action,
    payload: done.payload,
    op: done.sequence.stages[done.index - 1][0],
    scope: done.recovery,
  }
}

function ownerOf(done?: Done) {
  return done && sourceOf(done).op
}

/** The indexed instruction determines the lexical stack. A saved catch
 * contains either a protected block path or the error that selected an arm.
 * Its original error path can belong to a reactive rule or a relocated row. */
function matches(expected: Scope | undefined, frame: Recovery | undefined) {
  while (expected && frame) {
    const { op, arm, owner } = expected
    if (op.kind === 'parallel') {
      if (!('kind' in frame) || frame.group.op !== op || frame.index !== arm) return false
    } else {
      if ('kind' in frame || ownerOf(frame.done) !== owner) return false
      if (op.kind === 'withValue') {
        if (frame.binding?.op !== op) return false
      } else if (arm === -1) {
        if (frame.trap !== op) return false
      } else if (!frame.cause || handlerIndex(frame.cause, op.handlers) !== arm) return false
    }
    expected = expected.outer
    frame = frame.parent
  }
  return !expected && !frame
}

/** Build only for actions with suspended work. The owner is the instruction
 * whose completion advances a sequence or resolves one parallel branch.
 * Final stages pass that continuation through. Nothing is evaluated here. */
export function suspensionRoutes(action: Action) {
  const positions = new Map<string, Site>()
  const waits = new Map<Instruction, Map<Scope | undefined, Set<number>>>()
  function visit(op: Instruction, owner?: Instruction, scope?: Scope) {
    if (
      op.kind === 'sequence' ||
      op.kind === 'parallel' ||
      op.kind === 'recover' ||
      op.kind === 'withValue'
    )
      positions.set(JSON.stringify(op.path.slice(action.path.length)), { op, owner, scope })
    switch (op.kind) {
      case 'sequence':
        op.stages.forEach((stage, i) => {
          for (const step of stage) visit(step, i + 1 < op.stages.length ? step : owner, scope)
        })
        break
      case 'parallel':
        if (op.staged && op.body.length > 1) {
          op.body.forEach((child, arm) => visit(child, child, { op, arm, outer: scope, owner }))
        } else for (const child of op.body) visit(child, owner, scope)
        break
      case 'withValue':
      case 'recover': {
        const body = { op, arm: -1, outer: scope, owner }
        for (const child of op.body) visit(child, owner, body)
        if (op.kind === 'withValue') break
        op.handlers.forEach((handler, arm) => {
          const caught = { op, arm, outer: scope, owner }
          for (const child of handler.body) visit(child, owner, caught)
        })
        break
      }
      case 'wait': {
        if (!owner) break
        const options = waits.get(owner) ?? new Map<Scope | undefined, Set<number>>()
        const durations = options.get(scope) ?? new Set<number>()
        durations.add(op.duration)
        options.set(scope, durations)
        waits.set(owner, options)
        break
      }
      case 'guard':
      case 'chance':
        for (const child of op.body) visit(child, owner, scope)
        break
      // Atomic blocks cannot suspend.
    }
  }
  for (const op of action.instructions) visit(op)
  return {
    at(path: SourcePath, done?: Done, recovery?: Recovery) {
      const site = positions.get(JSON.stringify(path))
      if (site && site.owner === ownerOf(done) && matches(site.scope, recovery)) return site.op
    },
    allows(owner: Instruction, recovery: Recovery | undefined, due: number, now: number) {
      const options = waits.get(owner)
      if (!options || due < now) return false
      for (const [scope, durations] of options) {
        if (!matches(scope, recovery)) continue
        // The wait started between tick zero and this checkpoint.
        for (const duration of durations) if (duration <= due && due - duration <= now) return true
      }
      return false
    },
  }
}
