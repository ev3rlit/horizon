import assert from 'node:assert/strict'
import test from 'node:test'
import * as a from 'everlight-engine/observation/analysis'
import { pbrProfile, pbrResiduals } from '../../../scripts/composable-learning/pbr.mjs'

const close = (v, expected) =>
  assert.ok(Number.isFinite(v) && Math.abs(v - expected) < 1e-6, JSON.stringify({ v, expected }))
function surface() {
  const ramp = Array.from({ length: 20 }, (_, i) => i / 19)
  return {
    datum: 'neutral',
    normalY: 'up',
    colorEncoding: 'linear',
    commit: 'synthetic',
    boundary: 'valid',
    samples: {
      width: 5,
      height: 4,
      extentM: [0.5, 0.4],
      heightM: ramp.map((x) => x * 0.004),
      color: ramp.flatMap((x) => [x, x, x]),
      normal: ramp.flatMap((x) => [0, Math.sin(x), Math.cos(x)]),
      roughness: ramp.map((x) => 1 - x),
    },
  }
}
async function compare(r, c) {
  const result = await pbrResiduals(r, c)
  assert.equal(result.state, 'ok')
  return Object.fromEntries(result.rows.map((row) => [row.id, row]))
}
test('PBR terms serialize and compose; shuffling roughness preserves the histogram but reverses coupling', async () => {
  const p = a.profile({ ...pbrProfile.outputs, again: pbrProfile.outputs.tiltRoughness })
  const doc = JSON.parse(JSON.stringify(a.request(p, ['tiltRoughness', 'again'])))
  const compiled = a.compile(doc)
  assert.ok(compiled.ok)
  assert.equal(compiled.value.nodes.length, 2)
  assert.deepEqual(compiled.value.required, ['r', 'tilt'])
  const r = surface(),
    c = surface()
  c.samples.roughness.reverse()
  const x = await compare(r, c)
  close(x.roughnessContrast.reference, -16 / 19)
  close(x.roughnessContrast.candidate, 16 / 19)
  close(x.roughnessContrast.delta, 32 / 19)
  for (const key of ['luminanceRoughness', 'tiltRoughness']) {
    close(x[key].reference, -1)
    close(x[key].candidate, 1)
    close(x[key].delta, 2)
    close(x[key].distance, 2)
    assert.equal(x[key].unit, 'normalized')
  }
  close(x.normalTilt.reference, 0.5)
  assert.equal(x.normalTilt.unit, 'rad')
  assert.equal(x.normalTV.distance, 0)
  assert.deepEqual([...r.samples.roughness].reverse(), c.samples.roughness)
  const inverse = await compare(c, r)
  close(inverse.tiltRoughness.delta, -2)
})
test('PBR orientation respects the tangent convention and the pole is distinct from any azimuth', async () => {
  const r = surface(),
    c = surface()
  c.normalY = 'down'
  c.samples.normal = c.samples.normal.map((v, k) => (k % 3 === 1 ? -v : v))
  const matched = await compare(r, c)
  for (const row of Object.values(matched)) close(row.distance, 0)
  c.normalY = 'up'
  const flipped = await compare(r, c)
  close(flipped.normalTV.distance, 19 / 20)
  close(flipped.normalTilt.delta, 0)
  c.samples.normal = Array.from({ length: 20 }, () => [0, 0, 1]).flat()
  const flat = await compare(r, c)
  close(flat.normalTilt.delta, -0.5)
  close(flat.normalTV.distance, 19 / 20)
  assert.equal(flat.tiltRoughness.state, 'need')
})
test('PBR omitted, flat and incomplete channels never count as an exact match', async () => {
  const r = surface(),
    c = surface()
  c.samples.roughness.fill(0.5)
  let x = await compare(r, c)
  close(x.roughnessContrast.candidate, 0)
  for (const k of ['tiltRoughness', 'luminanceRoughness']) {
    assert.equal(x[k].reason, 'constant')
    assert.equal(x[k].distance, null)
  }
  c.samples.heightM.fill(0.001)
  x = await compare(r, c)
  assert.equal(x.roughnessContrast.state, 'need')
  assert.equal(x.roughnessContrast.reason, 'tiedCuts')
  for (const [reason, input] of [
    ['normalAxis', { ...r, normalY: undefined }],
    ['missingChannel', { ...r, samples: { ...r.samples, normal: undefined } }],
    ['estimated', { ...r, evidence: { normalX: 'estimated' } }],
    ['incomplete', { ...r, validity: { normalY: [0, ...new Array(19).fill(1)] } }],
  ]) {
    const missing = await compare(r, input)
    assert.equal(missing.normalTV.state, 'need')
    assert.equal(missing.normalTV.reason, reason)
    assert.equal(missing.tiltRoughness.reason, reason)
    assert.equal(missing.normalTilt.candidate, null)
    assert.equal(missing.tiltRoughness.delta, null)
    close(missing.roughnessContrast.distance, 0)
  }
  const partial = await compare(r, { ...r, validity: { roughness: [3, ...new Array(19).fill(1)] } })
  for (const key of ['roughnessContrast', 'luminanceRoughness', 'tiltRoughness'])
    assert.equal(partial[key].distance, null)
  close(partial.normalTilt.distance, 0)
  const missing = await compare(r, { ...r, colorEncoding: undefined })
  assert.equal(missing.luminanceRoughness.state, 'need')
  assert.equal(missing.blue.reason, 'colorTransfer')
  assert.equal(missing.blue.candidate, null)
  const { width, height, extentM } = r.samples
  const none = await pbrResiduals(r, { ...r, samples: { width, height, extentM } })
  assert.equal(none.state, 'need')
  assert.ok(none.rows.every((x) => x.distance === null && x.reason === 'missingChannel'))
})
test('PBR requires matched complete windows and compares color in linear space', async () => {
  const r = surface(),
    c = surface()
  for (const sample of [
    { ...r, origin: [0.1, 0] },
    { ...r, datum: 'base' },
    { ...r, samples: { ...r.samples, extentM: [0.5, 0.41] } },
    { ...r, boundary: 'repeat' },
    { ...r, coverage: new Array(20).fill(0.5) },
  ]) {
    const x = await pbrResiduals(r, sample)
    assert.equal(x.state, 'need')
    assert.equal(x.rows.length, 0)
  }
  c.coverage = new Array(20).fill(1)
  c.origin = [0, 0]
  c.colorEncoding = 'srgb8'
  c.samples.color = Array.from({ length: 20 }, () => [255, 128, 0]).flat()
  const x = await compare(r, c)
  close(x.red.delta, 0.5)
  close(x.green.candidate, 0.2158605)
  close(x.blue.delta, -0.5)
  close(x.tiltRoughness.delta, 0)
  assert.equal(x.luminanceRoughness.state, 'need')
})
