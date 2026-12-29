import test from 'node:test'
import assert from 'node:assert/strict'
import { compareCPU } from './cpu-controls.mjs'
import { summarizeGrid } from './grid-report.mjs'
function observations(id) {
  const manifest = {
    id,
    family: 'F05',
    metric: 'step',
    revision: 'stamp',
    sourceHash: 'record',
    basisHash: 'plane',
    observer: 'examiner',
    width: 640,
    height: 512,
    extentM: [5, 4],
    source: { rawNormalStrength: 1 },
    transfer: 'checked',
  }
  const plates = (backend) =>
    ['before', 'after'].map((side, i) => ({
      backend,
      side,
      key: 'body-' + i,
      digest: 'IR-' + i,
      raw: 'raw-' + i,
      p90: 9 + i,
      visible: 640 * 512,
      status: 'fail',
      scores: [80, 80, 80, 80, 80, 80, 80],
      emss: 80,
      aoError: 0,
      reasons: ['emss.below90'],
    }))
  return [
    { ...manifest, samples: plates('cpu') },
    {
      ...manifest,
      browser: 'example',
      script: 'hash',
      samples: [...plates('webgpu'), ...plates('webgl2')],
    },
  ]
}
test('the paired control retains precision differences, and rejects an unrelated graph, plane or incomplete transfer', () => {
  const [cpu, gpu] = observations('fixture')
  gpu.samples[1].p90 += 0.004
  gpu.samples[2].scores[4] -= 0.003
  gpu.samples[3].status = 'incomplete'
  gpu.samples[3].emss = null
  const pairs = compareCPU(cpu, gpu, 'question')
  assert.deepEqual(
    pairs.map((r) => r.slopeGap),
    [0, 0, 0.004, 0],
  )
  assert.deepEqual(
    pairs.map((r) => r.maxComponentGap),
    [0, 0.003, 0, 0],
  )
  assert.equal(pairs[3].difference, null)
  for (const patch of [
    { sourceHash: 'x' },
    { observer: 'x' },
    { transfer: 'unchecked' },
    { extentM: [4, 5] },
    { source: { rawNormalStrength: 2 } },
  ])
    assert.throws(() => compareCPU(cpu, { ...gpu, ...patch }, 'question'))
  for (const patch of [
    { digest: 'wrong' },
    { key: 'wrong' },
    { backend: 'unknown' },
    { side: 'before' },
  ]) {
    const changed = structuredClone(gpu)
    Object.assign(changed.samples[1], patch)
    assert.throws(() => compareCPU(cpu, changed, 'question'))
  }
})
test('a regression, a device disagreement and missing observations survive aggregation', () => {
  const rows = ['slope', 'blank', 'rise'].map((id) => observations(id)[1])
  for (const s of rows[1].samples)
    Object.assign(s, {
      emss: null,
      status: 'incomplete',
      scores: [80, 80, 80, 80, null, 80, 80],
      reasons: ['height.datum'],
    })
  const pass = { scores: [96, 96, 96, 96, 96, 96, 96], emss: 96, status: 'pass', reasons: [] }
  Object.assign(rows[0].samples[0], pass)
  Object.assign(rows[0].samples[2], pass)
  rows[0].samples[1].scores[5] = 79
  Object.assign(rows[2].samples[3], { ...pass, raw: 'other' })
  const small = new Map(rows.map((r) => [r.id, { measurement: { status: 'pass', emss: 90 } }]))
  const result = summarizeGrid(rows, small, [])
  const { webgpu, webgl2 } = result.backend
  assert.equal(webgpu.after.incomplete, 1)
  assert.equal(webgpu.changes.n, 2)
  assert.deepEqual(webgpu.lost, ['slope'])
  assert.equal(webgpu.lostComponents.roughness, 1)
  assert.equal(result.differentFloats, 1)
  assert.equal(webgl2.gained, 1)
  assert.deepEqual(result.changeFrom128.pass, { fail: 2, incomplete: 1 })
  assert.deepEqual(result.statusDifferences, [['rise', 1, 'fail', 'pass']])
  assert.equal(result.emssDeviceGap.max, 16)
  rows[1].observer = 'unrelated'
  assert.throws(() => summarizeGrid(rows, small, []))
})
