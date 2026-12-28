import test from 'node:test'
import assert from 'node:assert/strict'
import { comparisons, comparisonShots } from './comparisons'
import { bounds, defaults, edit, keys, parameters } from './parameters'

test('each plate changes exactly one editable argument in the same view, sharing default frames', () => {
  assert.deepEqual(
    comparisons.map((p) => p.key),
    keys,
  )
  const shared = new Set(comparisons.map((r) => r.view))
  assert.equal(comparisonShots.length, keys.length * 2 + shared.size)
  for (const { key, view, trio } of comparisons) {
    const { min, max } = bounds(key, defaults)
    assert.deepEqual(
      trio.map((t) => t.name),
      [view + '-min-' + key, view, view + '-max-' + key],
    )
    assert.deepEqual(
      trio.map((t) => t.value),
      [min, defaults[key], max],
    )
    for (const { value } of trio) {
      const p = edit(defaults, key, value)
      assert.deepEqual(parameters.parse(p), { ...defaults, [key]: value })
    }
  }
})
