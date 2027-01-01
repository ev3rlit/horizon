import test from 'node:test'
import assert from 'node:assert/strict'
import * as a from 'everlight-engine/observation/analysis'
import { analysisRegion, sampleTerrainGrid } from 'everlight-engine'
import { materialSpatialSource } from '@everlight/rendering/material'

const copy = (v: unknown) => JSON.parse(JSON.stringify(v))
function close(value: number | null | undefined, expected: number) {
  assert.ok(value != null && Math.abs(value - expected) < 1e-9, String(value))
}

function signal(n: number, micro: number, meso: number, macro: number, constant = 0) {
  const sign = (x: number) => (Math.floor(x) % 2 ? 1 : -1)
  return Float32Array.from(
    { length: n * n },
    (_, i) => constant + micro * sign(i % n) + meso * sign((i % n) / 2) + macro * sign(i / (8 * n)),
  )
}

function field(values: Float32Array, changes: Partial<a.GridInput> = {}, access: a.Access = {}) {
  const n = Math.sqrt(values.length)
  return a.grid(
    {
      width: n,
      height: n,
      values,
      quantity: 'height',
      role: 'elevation',
      unit: 'm',
      step: [0.1, 0.25],
      ...changes,
    },
    access,
  )
}

test('Equal total variance hides opposite changes at two scales while preserving coarse structure', async () => {
  const x = signal(32, 1, 2, 4)
  const y = signal(32, 2, 1, 4, 42)
  const result = await a.scaleResiduals(field(x), field(y))
  assert.equal(result.state, 'ok')
  const { rows } = result
  assert.deepEqual(
    rows.map((r) => r.id),
    ['micro', 'meso', 'macro'],
  )
  assert.deepEqual(
    rows.map((r) => r.scale),
    [
      [0.2, 0.5],
      [0.8, 2],
      [0.8, 2],
    ],
  )
  for (const [i, row] of rows.entries()) {
    assert.equal(row.axisUnit, 'm')
    assert.equal(row.unit, 'm')
    assert.deepEqual(row.step, [0.1, 0.25])
    close(row.reference, [1, 2, 4][i])
    close(row.candidate, [2, 1, 4][i])
    close(row.delta, [1, -1, 0][i])
    close(row.distance, [1, 1, 0][i])
  }
  for (const [key, values] of [
    ['reference', x],
    ['candidate', y],
  ] as const) {
    const variance = a.math.moments({ width: 32, height: 32, values }).variance!
    close(variance, 21)
    close(
      rows.reduce((sum, row) => sum + row[key]! ** 2, 0),
      variance,
    )
  }
  const comparison = a.comparisonSchema.parse(copy(result.comparison))
  close(a.rows(comparison, { feature: 'meso' }).rows[0].delta, -1)
})

test('Scale profile recomposes and serialized descriptors can be evaluated without samples', async () => {
  const terms = a.scaleProfile({ quantity: 'height', unit: 'm' }).outputs
  const p = a.profile({ ...terms, duplicate: terms.micro })
  const compiled = a.compile(copy(a.request(p, ['micro', 'duplicate'])))
  assert.ok(compiled.ok)
  assert.deepEqual(compiled.value.required, ['micro'])
  assert.equal(compiled.value.nodes.length, 1)
  const source = field(signal(16, 1, 2, 4))
  const config = copy({ levels: 2, bands: ['macro', 'micro'] })
  const result = await a.scaleDescriptor(source, config)
  assert.equal(result.state, 'ok')
  const d = a.descriptorSchema.parse(copy(result.descriptor))
  assert.deepEqual(d.features.macro.scale, [0.4, 1])
  assert.deepEqual(Object.keys(d.features), ['macro', 'micro'])
  close(d.features.micro.value, 1)
  const evaluation = a.evaluate(
    {
      schema: 'spatial-evaluation',
      version: 1,
      checks: [{ id: 'fine', from: 'micro', unit: 'm', required: true, min: 0.99, max: 1.01 }],
    },
    d.features,
  )
  assert.equal(evaluation.status, 'pass')
  const other = await a.scaleDescriptor(source, { ...config, levels: 3 })
  assert.equal(other.state, 'ok')
  assert.throws(() => a.compare(d, other.descriptor))
  assert.deepEqual(
    (await a.scaleResiduals(source, source, config)).rows.map((r) => r.id),
    config.bands,
  )
  for (const options of [
    { levels: 1 },
    { levels: 2.5 },
    { bands: [] },
    { bands: ['micro', 'micro'] },
    { bogus: 42 },
  ])
    await assert.rejects(a.scaleDescriptor(source, copy(options)))
})

test('Material height and non-image terrain share the same IR at supported window sizes', async () => {
  for (const n of [88, 128, 512]) {
    const heights = Float32Array.from(
      sampleTerrainGrid((x, y) => Math.sin(4 * Math.PI * x) + y, analysisRegion(0, 0, 1), n).heights,
    )
    const terrain = field(heights, { axes: ['east', 'north'], step: [1 / n, 1 / n] })
    const material = materialSpatialSource(
      {
        commit: 'synthetic',
        boundary: 'valid',
        datum: 'neutral',
        samples: { width: n, height: n, extentM: [1, 1], heightM: heights },
      },
      'height',
    )
    assert.equal(material.state, 'ok')
    const t = await a.scaleDescriptor(terrain)
    const m = await a.scaleDescriptor(material.source)
    assert.equal(t.state, 'ok')
    assert.equal(m.state, 'ok')
    assert.equal(t.descriptor.profile, m.descriptor.profile)
    for (const id of ['micro', 'meso', 'macro'])
      close(t.descriptor.features[id].value, m.descriptor.features[id].value!)
    assert.throws(() => a.compare(t.descriptor, m.descriptor))
    assert.equal((await a.scaleResiduals(terrain, material.source)).state, 'need')
  }
})

test('Missing, mismatched, incomplete or unevenly weighted windows never report zero distance', async () => {
  const values = signal(16, 1, 2, 4)
  const ref = field(values)
  const missing = new Uint8Array(values.length).fill(1)
  missing[5] = 3
  const weights = new Float64Array(values.length).fill(1)
  weights[5] = 0.5
  let releases = 0
  for (const candidate of [
    undefined,
    field(values, { origin: [1, 0] }),
    field(values, { step: [0.1, 0.2] }),
    field(values, { datum: 'other' }),
    field(values, { unit: 'cm' }),
    field(values, { boundary: 'repeat' }),
    field(values, { role: 'roughness' }),
    field(values, { encoding: 'srgb' }),
    field(values, { weights }),
    field(values, { validity: missing }, { onRelease: () => releases++ }),
  ]) {
    const result = await a.scaleResiduals(ref, candidate)
    assert.equal(result.state, 'need')
    assert.deepEqual(
      result.rows.map((r) => r.id),
      ['micro', 'meso', 'macro'],
    )
    assert.ok(
      result.rows.every(
        (r) =>
          r.state === 'need' &&
          r.reference === null &&
          r.candidate === null &&
          r.delta === null &&
          r.distance === null,
      ),
    )
  }
  assert.equal(releases, 1)
  const small = field(signal(10, 1, 0, 0))
  assert.equal((await a.scaleResiduals(small, small)).state, 'need')
  const result = await a.scaleResiduals(small, small, { bands: ['micro'] })
  assert.equal(result.state, 'ok')
  close(result.rows[0].distance, 0)
  const flat = field(signal(16, 0, 0, 0, 1))
  const baseline = await a.scaleResiduals(flat, flat)
  assert.equal(baseline.state, 'ok')
  assert.ok(baseline.rows.every((r) => r.distance === 0))
})

test('Release leases and reject stale reference before publishing a comparison', async () => {
  let revision = 0,
    releases = 0
  const values = signal(16, 1, 2, 4)
  const reference = field(values, {}, { latest: () => revision, onRelease: () => releases++ })
  const candidate = field(values, {}, { onRead: () => revision++, onRelease: () => releases++ })
  await assert.rejects(a.scaleResiduals(reference, candidate), /revisionConflict/)
  assert.equal(releases, 2)
})

test('A one-cell shift moves stripe variance from meso to micro at fixed block phase', async () => {
  const stripes = signal(16, 0, 1, 0)
  const shifted = stripes.map((_, i) => stripes[(i + 1) % stripes.length])
  const r = await a.scaleResiduals(field(stripes), field(shifted))
  assert.equal(r.state, 'ok')
  close(r.rows[0].delta, 1)
  close(r.rows[1].delta, -1)
  close(r.rows[2].delta, 0)
})

test('Normalized material channels retain unit and evidence separately from physical spacing', async () => {
  function material(
    amplitude: number,
    evidence: 'estimated' | 'measured',
    role: 'luminance' | 'roughness',
  ) {
    const roughness = signal(16, amplitude, 0, 0, 0.5)
    const color = Float32Array.from(
      { length: 3 * roughness.length },
      (_, i) => roughness[Math.floor(i / 3)],
    )
    const surface = materialSpatialSource(
      {
        samples: { width: 16, height: 16, extentM: [0.5, 1], color, roughness },
        commit: 'synthetic',
        boundary: 'valid',
        colorEncoding: 'linear',
        evidence: { [role]: evidence },
      },
      role,
    )
    assert.equal(surface.state, 'ok')
    return surface.source
  }
  for (const role of ['roughness', 'luminance'] as const) {
    const r = await a.scaleResiduals(
      material(0.25, 'measured', role),
      material(0.125, 'estimated', role),
    )
    assert.equal(r.state, 'ok')
    const row = r.rows[0]
    assert.equal(row.unit, 'normalized')
    assert.equal(row.axisUnit, 'm')
    assert.deepEqual(row.scale, [0.0625, 0.125])
    assert.equal(row.referenceEvidence, 'measured')
    assert.equal(row.candidateEvidence, 'estimated')
    close(row.delta, -0.125)
  }
})
