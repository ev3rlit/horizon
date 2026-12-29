import { z } from 'zod'
import { err, issue, ok, type Result } from '../result.js'
import type { Binding, Domain, Receipt } from '../progressive/types.js'
import type { editDocument } from './authoring.js'

/** A widget definition edit carries no authority, document revision or runtime input. */
export const uiProposalSchema = z.strictObject({
  scope: z.enum(['definition', 'use', 'placement']),
  path: z.array(z.union([z.string(), z.int().nonnegative()])).min(1),
  before: z.json(),
  after: z.json(),
})
export type UIProposalPart = { id: string; proposal: z.infer<typeof uiProposalSchema> }

/** Reuse widget authoring's atomic unit. A multi-proposal batch cannot be committed as one edit. */
export const uiProposals: Domain<UIProposalPart> = {
  id: 'uiProposals',
  maxBatch: 1,
  schema: z.strictObject({ id: z.string().min(1), proposal: uiProposalSchema }),
  reads: ['definition'],
  writes: ['definition'],
  effects: ['history'],
}
type Document = Extract<ReturnType<typeof editDocument>, { ok: true }>['value']

/** Bind one ordinary edit document. The document's allowed paths and view checks remain in force. */
export function bindUIProposals(
  doc: Pick<Document, 'read' | 'reviewer'>,
  canCommit: () => void = () => {},
): Binding<UIProposalPart, { revision: number }, object> {
  const jobs = new WeakMap<object, () => Result<Receipt>>()
  return {
    domain: uiProposals.id,
    read: () => ({ revision: doc.read().revision }),
    async prepare({ revision }, { initial, revisions }) {
      if (initial.length !== 1 || revisions.length) return err(issue('ui.batch', { kind: 'rejection' }))
      const { key, item } = initial[0]
      const command = {
        ...item.proposal,
        commandId: JSON.stringify(['progressive', revision, key]),
        document: doc.read().source.id,
        baseRevision: revision,
      }
      // The reviewer rechecks authority after preparing all following views.
      const reviewed = doc.reviewer(() => {
        canCommit()
        return true
      })(command)
      if (!reviewed.ok) return reviewed
      const approved = reviewed.value.approve()
      if (!approved.ok) return approved
      const token = Object.freeze({})
      jobs.set(token, () => {
        const result = approved.value()
        return result.ok
          ? ok({
              kind: 'committed',
              revision: result.value.revision,
              historyAdded: 1,
              changed: ['/' + command.path.join('/')],
            })
          : result
      })
      return ok(token)
    },
    discard(token) {
      jobs.delete(token)
    },
    commit(token) {
      const publish = jobs.get(token)
      if (!publish) return err(issue('ui.stale', { kind: 'rejection', path: ['job'] }))
      jobs.delete(token)
      return publish()
    },
  }
}
