import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import evidence from '../../../docs/features/procedural-material/verification/03-comparison.json'
import { verifyMaterialReference, materialReferenceSchema } from '../src/features/material/research'

function fixture(file: string) {
  return readFileSync(
    new URL('../../../docs/features/procedural-material/verification/' + file, import.meta.url),
    'utf8',
  ).trim()
}

test('the offline CPU report uses the pinned concrete files and preserves the two geometry controls', () => {
  const digests = Object.fromEntries(
    fixture('inputs.sha256')
      .split('\n')
      .map((row) => row.split(/\s+/))
      .filter(([, file]) => file.startsWith('concrete_wall_005_'))
      .map(([hash, name]) => [name, hash]),
  )
  const ref = materialReferenceSchema.parse(evidence.reference)
  assert.equal(verifyMaterialReference(ref, digests).status, 'verified')
  assert.equal(ref.heightScale, null)
  assert.equal(evidence.emss, null)
  assert.equal(evidence.status, 'incomplete')
  assert.equal(evidence.rows.length, 24)
  assert.equal(evidence.calibration.seed, 7)
  const variants = ['A', 'B', 'C0', 'C1']
  for (let seed = 7; seed <= 12; seed++) {
    const rows = evidence.rows.filter((row) => row.seed === seed)
    assert.deepEqual(
      rows.map((row) => row.variant),
      variants,
    )
    assert.equal(rows[0].geometrySHA256, rows[1].geometrySHA256)
    assert.equal(rows[2].geometrySHA256, rows[3].geometrySHA256)
    assert.notEqual(rows[0].geometrySHA256, rows[2].geometrySHA256)
  }
  for (const [variant, values] of Object.entries(evidence.developmentMeans)) {
    const rows = evidence.rows.filter((row) => row.variant === variant && row.seed !== 7)
    for (const key of Object.keys(values) as (keyof typeof values)[]) {
      const mean = rows.reduce((sum, row) => sum + row[key], 0) / rows.length
      assert.equal(values[key], mean)
    }
  }
})

test('MapSynth raw and tone rows change mean RGB while keeping the exact slope distance', () => {
  const rows = fixture('result.csv')
    .split('\n')
    .slice(1)
    .map((row) => row.split(','))
  function mean(mode: string, column: number) {
    const data = [8, 9, 10, 11].map((seed) =>
      Number(rows.find((row) => row[0] === mode + '-' + seed)![column]),
    )
    return data.reduce((a, b) => a + b) / data.length
  }
  assert.equal(mean('raw', 3).toFixed(5), '82.43465')
  assert.equal(mean('tone', 3).toFixed(5), '5.99175')
  assert.equal(mean('raw', 2), mean('tone', 2))
  assert.equal(mean('raw', 2).toFixed(4), '6.4884')
  assert.deepEqual(rows.find((row) => row[0] === 'reference-flipped-y')?.slice(1), rows[0].slice(1))
})
