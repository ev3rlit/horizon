import { z } from 'zod'

// The wire describes registered policies only. The selected domain validates every item.
const key = z.string().min(1)
const item = z.unknown().refine((v) => v !== undefined)
const policy = {
  partition: z.enum(['sections', 'each', 'chunk', 'within', 'all']),
  size: z.int().positive().max(1024).optional(),
}
const run = z.int().positive()
const sequence = { run, expectedVersion: z.int().nonnegative() }
const items = z.array(item).max(1024)
export const start = z.strictObject({
  ...sequence,
  ...policy,
  kind: z.literal('start'),
  binding: z.enum(['modelParts', 'uiProposals']),
  input: z.enum(['finite', 'open']),
  sections: z.array(z.strictObject({ id: key, items, cutAfter: z.literal(true).optional() })).max(1024),
  assembly: item.optional(),
  alias: key.optional(),
  firstSectionSize: z.int().positive().max(1024).optional(),
})
export type Start = z.infer<typeof start>
export const progressCommand = z
  .discriminatedUnion('kind', [
    start,
    z.strictObject({
      ...sequence,
      kind: z.literal('append'),
      section: key,
      items,
      more: z.literal(true).optional(),
    }),
    z.strictObject({
      ...sequence,
      kind: z.literal('revise'),
      edits: z
        .array(z.strictObject({ key, beforeDigest: key, item }))
        .min(1)
        .max(1024),
    }),
    z.strictObject({ ...sequence, kind: z.literal('replan'), ...policy, cutAfterKey: key.optional() }),
    z.strictObject({ ...sequence, kind: z.enum(['next', 'pause', 'resume', 'stop', 'cut', 'end']) }),
  ])
  .refine(
    (p) =>
      !('partition' in p) ||
      (p.partition === 'chunk' || p.partition === 'within') === (p.size !== undefined),
  )

export const progressQuery = z.strictObject({
  progress: z.strictObject({ run, previewId: key.optional() }),
})
