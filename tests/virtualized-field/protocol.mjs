// Fixture migration for the approved 04C consumer only. Both ends are fixed
// before measurement. No timing sample, scene, clock or tolerance is normalized.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
export const isC = (series) => /^c[23]$/.test(series)
export const extraInputs = [
  'packages/engine/src/observation/revisions.ts',
  'packages/engine/src/observation/directory.ts',
  'packages/rendering/src/representation/voxel-grid.ts',
  'packages/rendering/src/representation/tile-medium.ts',
]
export function verifyFixtures(series, base, actual) {
  if (!isC(series)) return assert.deepEqual(actual, base)
  const pairs = JSON.parse(
    readFileSync('docs/features/virtualized-field/evidence/04/protocol.json', 'utf8'),
  )
  const allowed = ['browser.entry.mjs', 'replay.mjs', 'series.mjs'].map(
    (n) => 'tests/virtualized-field/' + n,
  )
  assert.deepEqual(Object.keys(pairs).sort(), allowed)
  const current = { ...base }
  for (const path of allowed) {
    const [before, after] = pairs[path]
    assert.match(after, /^[a-f0-9]{64}$/)
    assert.equal(base[path], before, path)
    current[path] = after
  }
  assert.deepEqual(actual, current)
}
