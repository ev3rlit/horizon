/** Observe constraint residuals without changing the solver state. @module */
import { constraint, type Rule, type ConstraintState } from '../../constraints/index.js'
import { moments } from '../math/moments.js'
import { reject } from './source.js'

/** One committed state. Keep native units and equation families separate even when their vectors have the same length. */
export function residuals(state: ConstraintState, rules: readonly Rule[]) {
  const ids = new Set<string>()
  const rows = rules.map((rule) => {
    if (!rule.id || ids.has(rule.id)) reject('constraintIdentity')
    ids.add(rule.id)
    if (!Number.isFinite(rule.tolerance) || rule.tolerance < 0) reject('tolerance', rule.id)
    return {
      ...constraint.residual(state, rule),
      kind: rule.kind,
      tolerance: rule.tolerance,
      reason: rule.active ? null : (rule.reason ?? 'inactive'),
    }
  })
  const groups = new Map<string, typeof rows>()
  for (const row of rows) {
    const key = row.kind + '/' + row.unit
    const group = groups.get(key) ?? []
    group.push(row)
    groups.set(key, group)
  }
  const summaries = Array.from(groups.values(), (group) => {
    const { kind, unit } = group[0]
    const active = group.filter((r) => r.active)
    const count = active.length
    const width = active[0]?.components.length ?? 0
    if (active.some((r) => r.components.length !== width)) reject('componentCount')
    const violations = active.filter((r) => !r.satisfied).length
    const mean = (value: (row: (typeof rows)[number]) => number) =>
      count ? moments({ width: count, height: 1, values: active.map(value) }).mean : null
    const componentMeans = Array.from({ length: width }, (_, i) => mean((r) => r.components[i]))
    return {
      kind,
      unit,
      count,
      inactive: group.length - count,
      componentMeans,
      signedMean: width === 1 ? componentMeans[0] : null,
      meanMagnitude: mean((r) => r.raw),
      violations,
      violationRate: count ? violations / count : null,
    }
  })
  return { rows, summaries }
}
