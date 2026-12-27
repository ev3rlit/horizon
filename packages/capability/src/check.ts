import { z } from 'zod'

const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/)
const text = z.string().min(1)
export const fingerprints = z.strictObject({
  input: digest,
  sources: digest,
  engine: digest,
  config: digest,
  checker: digest,
  environment: digest,
})
export const observation = z.strictObject({
  outcome: z.enum(['compiled', 'rejected', 'submitted', 'replayed', 'measured', 'error']),
  facts: z.array(z.strictObject({ kind: text, id: text, value: z.json() })),
})
export const identity = z.strictObject({
  example: text,
  variant: text,
  scope: z.enum(['plan', 'recording', 'gameplay', 'device']),
  profile: text,
  checkId: text,
})
export const checkSchema = identity.extend({
  expected: digest,
  current: fingerprints.nullable(),
  result: z
    .strictObject({
      used: fingerprints,
      observed: observation,
      verdict: z.enum(['pass', 'fail']),
      artifact: z.strictObject({ ref: z.string().regex(/^records\/[a-f0-9]{64}\.json$/), digest }),
    })
    .nullable(),
})
export type Check = z.infer<typeof checkSchema>
export type Identity = z.infer<typeof identity>
export type Digests = z.infer<typeof fingerprints>

/** Compare the observation with the published inputs, never the caller's working tree. */
export function checkStatus({ current, result }: Check) {
  const axes = fingerprints.keyof().options
  const changed = result ? axes.filter((key) => current?.[key] !== result.used[key]) : []
  const status = !result
    ? 'unverified'
    : changed.length
      ? 'stale'
      : result.verdict === 'fail' || result.observed.outcome === 'error'
        ? 'failed'
        : 'matched'
  return { status, changed } as const
}
