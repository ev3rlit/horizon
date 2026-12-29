import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { colorForComparison } from './grid-color.mjs'
import { alignRows } from './native-reference.mjs'
import { normalProfile } from './native-stats.mjs'
import { rows } from '../audit.mjs'
import { planeExtent, extentOf } from './extent.mjs'
import { components, orientation, periodicity, network, morphology } from './structure.mjs'
import { captures, lobe } from './light.mjs'
import { compareMaterial } from '@everlight/rendering/material'
test('a vertical calibrated plane recovers both axes only for its pinned source', () => {
  const plane = JSON.parse(readFileSync(new URL('stone-plane.json', import.meta.url)))
  assert.deepEqual(planeExtent(plane), [2, 2])
  const asset = rows.find((x) => x.asset_id === plane.id)
  assert.deepEqual(extentOf(asset), [2, 2])
  assert.equal(extentOf({ ...asset, files_hash: 'replacement' }), null)
  const face = plane.objects.find((o) => o.name === 'Plane').faces[0]
  face[1].uv[0] = 0.5
  assert.throws(() => planeExtent(plane))
  face[1].uv[0] = 1
  face[3].point[1] += 0.1
  assert.throws(() => planeExtent(plane))
})
test('network measures physical length, isolated cracks and branch clusters', () => {
  const n = 17,
    m = new Uint8Array(n * n)
  for (let i = 2; i < 15; i++) {
    m[8 * n + i] = 1
    m[i * n + 8] = 1
  }
  const a = network(m, n, n, 0.2, 0.1)
  assert.equal(a.branches, 1)
  assert.equal(a.lengthM, 3.6)
  assert.equal(a.largest, 1)
  m[0] = 1
  m[1] = 1
  const two = network(m, n, n, 0.2, 0.1)
  assert.equal(two.branches, 1)
  assert.ok(Math.abs(two.largest - 3.6 / 3.8) < 1e-6)
  assert.equal(components(m, n, n, 0.2, 0.1).length, 2)
  assert.equal(network(new Uint8Array(n * n), n, n, 0.1, 0.1).largest, null)
})
test('a registered periodic grid has two physical periods, rotation and no invented axis on a flat field', () => {
  const n = 96
  const p = Float32Array.from(
    { length: n * n },
    (_, i) => Math.cos(((i % 96) * Math.PI) / 6) + 0.4 * Math.cos((Math.floor(i / n) * Math.PI) / 8),
  )
  assert.deepEqual(periodicity(p, n, n, 0.002, 0.003), { pitchM: [0.024, 0.048], rowShift: 0 })
  const frame = { width: n, height: n, extentM: [0.192, 0.288], roughness: new Float32Array(p.length) }
  const s = morphology(frame, p)
  // The one-pixel derivative border omits a small fraction of the second wave.
  assert.ok(Math.abs(s.axis - Math.PI / 2) < 1e-4)
  assert.equal(s.bins.length, 12)
  assert.ok(Math.abs(s.bins.reduce((a, b) => a + b, 0) - 1) < 1e-6)
  p.fill(1)
  assert.equal(orientation(p, n, n, 0.002, 0.003).axis, null)
  assert.deepEqual(periodicity(p, n, n, 0.002, 0.003), { pitchM: [null, null], rowShift: null })
  assert.equal(morphology(frame, p).sizeM, null)
})
test('a matched sphere or coupon earns full marks only with a measured height and all three lights', () => {
  const n = 64,
    N = n * n
  const sample = {
    width: n,
    height: n,
    extentM: [1, 1],
    roughness: new Float32Array(N).fill(0.28),
    color: new Float32Array(3 * N).fill(0.3),
    normal: Float32Array.from({ length: 3 * N }, (_, i) => Number(i % 3 === 2)),
    metallic: new Float32Array(N),
    heightM: new Float32Array(N),
    resolutionM: 1e-6,
  }
  const strip = lobe(sample)
  assert.equal(strip.peakDeg, 0)
  assert.ok(strip.widthDeg > 0)
  for (const kind of ['plane', 'sphere']) {
    const lit = { ...sample, captures: captures(sample, kind) }
    assert.equal(compareMaterial(lit, lit).emss, 100)
    const unknown = compareMaterial({ ...lit, resolutionM: undefined }, lit)
    assert.equal(unknown.status, 'incomplete')
    assert.equal(unknown.emss, null)
    assert.ok(unknown.reasons.includes('height.datum'))
    const empty = captures(sample, kind, new Float32Array(N))
    assert.ok(empty.directional.every((v) => v === 0))
    assert.ok(compareMaterial(lit, { ...lit, captures: empty }).scores[0] < 100)
  }
})
test('every source has an identified base color, normal, metal and a reason for withholding depth', () => {
  const read = (name) =>
    readFileSync(new URL(name + '.jsonl', import.meta.url), 'utf8')
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s))
  const records = read('source')
  assert.deepEqual(
    records.map((r) => r.id),
    rows.map((r) => r.asset_id),
  )
  for (const [i, r] of records.entries()) {
    assert.equal(r.revision, rows[i].files_hash)
    assert.deepEqual(r.extentM, extentOf(rows[i]))
    for (const key of ['blend', 'gltf', r.colorKey, 'Rough', 'nor_gl'])
      assert.match(r.pins[key][0], /^[a-f0-9]{64}$/)
    if (!r.physical) assert.ok(!r.binding.height || !r.pins.heightPng)
    assert.equal(r.binding.metal === 0, !r.pins.Metal)
    if (!r.ao) assert.equal(r.glAO, null)
  }
  assert.equal(records.filter((r) => r.physical).length, 861)
  assert.equal(records.filter((r) => !r.ao).length, 5)
  assert.equal(records.filter((r) => r.negative).length, 2)
  assert.equal(records.find((r) => r.id === 'fabric_pattern_07').colorKey, 'col_1')
})

test('area reconstruction preserves each column, channel and full physical support', () => {
  const same = [1, 2, 3, 4, 5, 6, 7, 8]
  assert.deepEqual(Array.from(alignRows(2, 2, 2, 2, (i) => same[i])), same)
  const rows = [0, 0, 6, 3, 3, 6, 3, 6, 6, 3, 0, 0]
  const dst = alignRows(2, 2, 3, 2, (i) => rows[i])
  assert.deepEqual(Array.from(dst), [1, 2, 5, 4, 5, 4, 1, 2])
  for (let i = 0; i < 4; i++)
    assert.equal((dst[i] + dst[i + 4]) / 2, (rows[i] + rows[i + 4] + rows[i + 8]) / 3)
  assert.throws(() => alignRows(2, 2, 4, 2, (i) => i), /unregistered/)
})
test('uncovered texels are excluded while a single inverted visible normal remains observable', () => {
  const plus = [1, 1, 2],
    minus = [1, 1, 0],
    right = [2, 1, 1]
  const vectors = [...plus, ...plus, ...right, ...minus]
  const profile = normalProfile(vectors, 4, 3, 2)
  assert.equal(profile.negativeZ, 1)
  assert.deepEqual(profile.angles, [0, 0, 180, 180])
  const clipped = normalProfile(vectors, 4, 3, 2, [1, 1, 1, 0])
  assert.equal(clipped.negativeZ, 0)
  assert.deepEqual(clipped.angles, [0, 0, 90, 90])
  assert.throws(() => normalProfile(vectors, 4, 3, 2, [1, 1]))
})

test('associated GPU color is reconstructed once before shading and EMSS', () => {
  const cpu = new Float32Array([1, 0.5, 0.125, 0.25, 0, 0, 0, 0, 0.2, 0.3, 0.4, 1])
  assert.deepEqual(colorForComparison(cpu.slice(), 'cpu'), cpu)
  for (const backend of ['webgpu', 'webgl2']) {
    const plane = cpu.slice()
    for (let i = 0; i < plane.length; i++) if (i % 4 !== 3) plane[i] *= plane[i - (i % 4) + 3]
    assert.deepEqual(colorForComparison(plane, backend), cpu)
  }
  assert.throws(() => colorForComparison(new Float32Array([0, 0, 0, 1.1]), 'webgpu'))
  assert.throws(() => colorForComparison(new Float32Array(3), 'webgl2'))
})
