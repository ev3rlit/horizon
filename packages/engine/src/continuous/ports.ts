import { z } from 'zod'
import { createInterfaceHost } from '../interface/create.js'
import { fail, type LiveOwner } from '../live/schema.js'
import { freeze } from '../declarations.js'
import { ensure, type AuthoringBranch } from './branch.js'
import type { Approval, openAuthoring } from './owner.js'

/** Register an isolated contributor document with the existing Live ledger and CLI. */
export function bindAuthoringBranch(branch: AuthoringBranch): LiveOwner {
  return {
    kind: 'authoring',
    id: branch.id,
    rebaseValues: true,
    capabilities: { editing: ['values', 'history'], baseRevision: branch.base.revision },
    observe: branch.read,
    apply(p, guard) {
      if (p.history) return branch[p.history as 'undo' | 'redo'](guard)
      if (!p.values) fail('denied')
      try {
        return branch.batch([{ set: p.values }], p.baseRevision, guard)
      } catch (error) {
        if (error instanceof Error && /^authoring\.(conflict|stale|denied)$/.test(error.message))
          fail(error.message.slice('authoring.'.length))
        throw error
      }
    },
  }
}

/** Expose only host-approved plans by opaque reference. Revoke the owning grant on disconnect. */
export function bindAuthoringTarget(
  id: string,
  owner: ReturnType<typeof openAuthoring>,
  lookup: (ref: string, writer: string) => Approval | undefined,
): LiveOwner {
  return {
    kind: 'authoring',
    id,
    capabilities: { editing: ['proposal', 'history'] },
    observe: owner.read,
    apply(p, guard) {
      const approval = typeof p.proposal === 'string' ? lookup(p.proposal, p.changeId.writer) : undefined
      const outcome = p.history
        ? owner[p.history as 'undo' | 'redo'](guard)
        : approval
          ? owner.apply(approval, guard)
          : fail('denied')
      if (outcome.status === 'deferred' || outcome.status === 'rejected')
        fail(outcome.status, { reason: outcome.reason ?? null })
      return outcome
    },
  }
}

const spec = z.strictObject({ unit: z.string().min(1), min: z.int(), max: z.int(), atLeast: z.int() })
/** Bind a single editable integer field to the standard authenticated Interface transport.
 * The caller owns the connection, its lifetime and the choice of subject and field. */
export function authoringConnection(
  branch: AuthoringBranch,
  subject: string,
  key: string,
  range: z.input<typeof spec>,
  control = true,
) {
  const { min, max, unit, atLeast } = spec.parse(range)
  const id = branch.id
  ensure(Object.hasOwn(branch.read().values, key) && !(key in Object.prototype), 'field')
  const actions = freeze({ [key]: { min, max, effects: ['branch.edit'] } })
  const host = createInterfaceHost({
    [id]: {
      title: id,
      definition: {
        target: id,
        clock: 'revision',
        fields: { [key]: { meaning: key, unit } },
        actions,
        goal: { id: 'threshold', fields: [key] },
      },
      test: { field: key, unit, atLeast },
      arguments: { [key]: { unit } },
    },
  })
  const client = host.connect({
    subject,
    control,
    targets: {
      [id]: {
        observe() {
          const { revision, values } = branch.read(),
            v = values[key]
          ensure(typeof v === 'number' && Number.isSafeInteger(v), 'field')
          return {
            target: id,
            run: id,
            generation: 1,
            clock: 'revision',
            subject,
            revision: 0,
            commit: revision,
            timeUs: 0,
            values: { [key]: v },
            actions,
            goal: 'threshold',
            version: 1,
            condition: v >= atLeast,
          }
        },
        submit(_, action, value) {
          if (!control || action !== key) return { status: 'rejected', delivery: 'none' }
          try {
            branch.edit({ [key]: value })
            return { status: 'applied', delivery: 'delivered' }
          } catch {
            return { status: 'rejected', delivery: 'none' }
          }
        },
      },
    },
  })
  return {
    dispatch: client.dispatch,
    call: client.call,
    onReset: client.onReset,
    readOnly: !control,
    close() {
      client.close()
      host.close()
    },
  }
}
