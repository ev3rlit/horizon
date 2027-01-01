import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { TestContext } from 'node:test'

// Keep the original section even for repeated names. Associate only actual assertions with rows.
export const rows = readFileSync(
  new URL('../../docs/features/spatial-analysis/coverage.ko.md', import.meta.url),
  'utf8',
)
  .split('\n')
  .flatMap((line, i) => {
    const id = line.match(/\[(A\d+)\]\(acceptance\.ko\.md/)?.[1]
    const section = line.split('|')[1]?.trim()
    return !id
      ? []
      : Array.from(line.matchAll(/\[\x60([^\x60]+)\x60\]/g), (m) => ({
          line: i + 1,
          id,
          section,
          name: m[1],
        }))
  })
type Measurement = number | string | null | boolean
export const results = (t: TestContext) => {
  const id = t.name.slice(0, 3)
  return (names: string, unit: string, actual: Measurement[], expected: Measurement[]) => {
    const coverage = names.split('|').flatMap((name) => {
      const matched = rows.filter((row) => row.id === id && row.name === name)
      assert(matched.length, id + ' not linked to ' + name)
      return matched
    })
    assert.equal(actual.length, expected.length)
    let maxError = 0
    expected.forEach((ref, i) => {
      const v = actual[i]
      if (typeof ref === 'number' && typeof v === 'number') {
        const diff = Math.abs(ref - v)
        maxError = Math.max(maxError, diff)
        assert(diff <= 1e-9 * (1 + Math.abs(ref)), names + '[' + i + '] ' + v + ' vs ' + ref)
      } else assert.equal(v, ref, names)
    })
    t.diagnostic(JSON.stringify({ id, coverage, unit, actual, expected, maxError }))
  }
}
