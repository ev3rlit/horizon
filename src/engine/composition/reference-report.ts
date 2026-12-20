import { z } from 'zod'
import { freeze, sameData } from '../declarations.js'
import { diagnosticLimit } from '../diagnostic-page.js'
import { id } from '../identifier.js'
import { readIssue, type EngineIssue } from '../result.js'

const path = z.array(z.union([z.string(), z.int().nonnegative()])).min(1)
const example = z.strictObject({
  entity: id,
  subject: z
    .string()
    .max(129)
    .regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}(?:\.[A-Za-z][A-Za-z0-9_-]{0,63})?$/),
  reason: z.enum(['missing', 'readOnly']),
  count: z.int().positive(),
})
const site = z
  .strictObject({
    path,
    access: z.enum(['read', 'write', 'relation']),
    affected: z.int().positive(),
    examples: z.array(example).min(1).max(2),
  })
  .refine((s) => {
    const token = s.path.at(-1)
    if (
      s.access === 'relation'
        ? token !== 'to'
        : !['entity', 'component', 'relation'].includes(String(token))
    )
      return false
    return (
      s.affected === s.examples.reduce((n, item) => n + item.count, 0) &&
      new Set(s.examples.map((item) => item.reason)).size === s.examples.length &&
      s.examples.every((e) => e.reason !== 'readOnly' || (token === 'component' && s.access === 'write'))
    )
  })
const report = z
  .strictObject({
    sites: z.array(site).min(1).max(diagnosticLimit),
    total: z.int().positive(),
    omitted: z.int().nonnegative(),
    complete: z.boolean(),
  })
  .refine(
    (r) =>
      r.total === r.omitted + r.sites.length &&
      new Set(r.sites.map((entry) => JSON.stringify(entry.path))).size === r.sites.length,
  )
export type ReferenceSite = z.infer<typeof site>
export type ReferenceReport = z.infer<typeof report>

/** Older errors for one location carry the same four context fields.
 * Never infer a group from an arbitrary error message. */
export function referenceReport(problem: EngineIssue): ReferenceReport | undefined {
  const { code, phase, context, path } = readIssue(problem)
  if (code !== 'composition.invalid' || phase !== 'compile') return
  const { entity, subject, access, reason } = context
  if (context.references !== undefined) {
    const group = report.safeParse(context.references)
    if (!group.success) return
    const first = group.data.sites[0]
    const sample = first.examples[0]
    if (
      sameData(first.path, path) &&
      first.access === access &&
      sample.entity === entity &&
      sample.subject === subject &&
      sample.reason === reason
    )
      return freeze(group.data)
    return
  }
  const one = site.safeParse({
    path,
    access,
    affected: 1,
    examples: [{ entity, subject, reason, count: 1 }],
  })
  if (one.success) return freeze({ sites: [one.data], total: 1, omitted: 0, complete: true })
}

export function referenceMessage({ path, examples }: ReferenceSite) {
  const member = path.at(-1)
  return examples
    .map(({ subject, entity, reason, count }) => {
      const prefix =
        reason === 'readOnly'
          ? '파생 값은 쓸 수 없습니다. '
          : member === 'entity' || member === 'to'
            ? '알 수 없는 엔티티 '
            : member === 'relation'
              ? '알 수 없는 관계 '
              : '알 수 없는 컴포넌트 '
      const affected = count > 1 ? ' (' + entity + ' 포함 ' + count + '개 개체)' : ''
      return prefix + subject + affected
    })
    .join(' · ')
}
