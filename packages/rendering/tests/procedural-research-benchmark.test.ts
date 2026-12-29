import assert from 'node:assert/strict'
import test from 'node:test'
import {
  gradeMaterial,
  gradeMaterialMatrix,
  gradeMaterialVotes,
  materialConditions,
  materialReferences,
  verifyMaterialReference,
  type MaterialReference,
  type MaterialVote,
} from '../src/features/material/research'

test('representative and exhaustive tables have disjoint seed splits and full pair coverage', () => {
  const table = materialConditions()
  assert.equal(table.length, 1800)
  assert.equal(new Set(table.map((x) => x.id)).size, 1800)
  const sample = table.filter((x) => x.seed === 8 && x.path === 'baked' && x.api === 'webgpu')
  assert.equal(sample.length, 60)
  const axes = ['resolution', 'shape', 'light', 'mmPerPixel', 'angle'] as const
  for (const x of axes)
    for (const y of axes)
      if (x !== y) {
        const distinct = (axis: typeof x) => new Set(sample.map((r) => r[axis])).size
        assert.equal(new Set(sample.map((r) => [r[x], r[y]].join('/'))).size, distinct(x) * distinct(y))
      }
  const all = materialConditions('holdout', 'full')
  assert.equal(all.length, 21600)
  assert.deepEqual([...new Set(all.map((x) => x.seed))], [101, 102, 103, 104, 105])
})

test('matrix uses scoped keys and never averages around missing, repeated or conflicting samples', () => {
  const table = materialConditions()
  const rows = table.map(({ id, seed }) => ({
    id,
    grade: gradeMaterial(Array(7).fill(100 - (seed - 8))),
  }))
  const report = gradeMaterialMatrix(table, rows)
  assert.equal(report.status, 'pass')
  assert.equal(report.routes.length, 6)
  for (const route of report.routes) {
    assert.equal(route.grade.emss, 98)
    assert.equal(route.worstSeed, 96)
    assert.equal(route.seedVariance, 2)
    assert.equal(route.measurements, 300 + 25 * 5 + 300)
    assert.equal(route.observations, 300)
  }
  const expected = table.slice(0, 2)
  const [a, b] = rows
  assert.equal(gradeMaterialMatrix(expected, [b]).status, 'incomplete')
  assert.equal(gradeMaterialMatrix(expected, [a, a, b]).status, 'invalid')
  assert.equal(
    gradeMaterialMatrix(expected, [
      a,
      { ...b, grade: gradeMaterial([100, 100, 97, 100, 100, 100, 100]) },
    ]).status,
    'invalid',
  )
  const repeated = [expected[0], { ...expected[0], id: 'other' }]
  assert.equal(gradeMaterialMatrix(repeated, [a, { ...a, id: 'other' }]).status, 'invalid')
  const distinct = [expected[0], { ...expected[0], id: 'light', light: 'hdri' as const }]
  assert.equal(
    gradeMaterialMatrix(distinct, [a, { ...a, id: 'light' }]).routes[0].measurements,
    2 + 5 + 1,
  )
})

test('blinded votes need 24 independent viewers and report sampling uncertainty', () => {
  const votes: MaterialVote[] = Array.from({ length: 24 }, (_, i) => ({
    reviewer: 'reviewer' + i,
    choice: i < 12 ? 'generated' : 'reference',
    still: true,
    motion: true,
  }))
  const result = gradeMaterialVotes(votes)
  assert.equal(result.status, 'pass')
  assert.equal(result.mean, 0.5)
  assert.ok(result.standardError! > 0)
  assert.equal(gradeMaterialVotes(votes.map((v, i) => ({ ...v, author: i === 0 }))).status, 'incomplete')
  assert.equal(gradeMaterialVotes([...votes, votes[0]]).status, 'invalid')
})

test('provenance rejects split leakage through either original identity or reused bytes', () => {
  const scan: MaterialReference = {
    assetId: 'original',
    origin: 'original',
    family: 'stone',
    split: 'development',
    sourceURL: 'https://example.com/scan',
    sourceRevision: '1',
    license: 'CC0',
    credit: 'studio',
    fileDigests: { scan: 'a'.repeat(64) },
    channels: { color: 'scan' },
    channelUnits: { color: 'reflectance' },
    encodings: { color: 'sRGB' },
    confidence: { color: 1 },
    extentM: [1, 2],
    crop: [0, 0, 32, 64],
    rotation: 0,
    basis: 'GL',
    heightDatum: null,
    heightScale: null,
    missing: { heightDatum: 'no scan', heightScale: 'no scan' },
  }
  assert.equal(materialReferences([scan], ['stone', 'metal']).missing.length, 5)
  assert.equal(verifyMaterialReference(scan, scan.fileDigests).status, 'verified')
  assert.equal(verifyMaterialReference(scan, {}).status, 'incomplete')
  assert.equal(verifyMaterialReference(scan, { scan: 'b'.repeat(64) }).status, 'invalid')
  const crop = { ...scan, assetId: 'crop', split: 'holdout' as const }
  assert.throws(() =>
    materialReferences([scan, { ...crop, fileDigests: { scan: 'b'.repeat(64) } }], ['stone']),
  )
  assert.throws(() => materialReferences([scan, { ...crop, origin: 'fresh' }], ['stone']))
  assert.throws(() => materialReferences([{ ...scan, missing: {} }], ['stone']))
})
