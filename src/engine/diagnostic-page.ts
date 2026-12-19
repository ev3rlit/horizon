export const diagnosticLimit = 200

/** Account for both per-validator truncation and the final display budget.
 * An omitted count appears only on the first item of a validation group. */
export function diagnosticPage<T extends { parent?: number; omitted?: number }>(
  locations: readonly T[],
) {
  const entries = locations.slice(0, diagnosticLimit)
  let total = 0,
    causes = 0
  for (const diagnostic of locations) {
    const count = 1 + (diagnostic.omitted ?? 0)
    total += count
    if (diagnostic.parent !== undefined) causes += count
  }
  return { entries, total, causes, omitted: total - entries.length }
}
