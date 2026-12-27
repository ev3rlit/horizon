// Synthetic evidence only. This suite cannot launch the full preflight or a GPU trial.
import assert from 'node:assert/strict'
import { mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { ModelObservation } from '../../packages/engine/src/modeling/index.js'
import {
  bytes,
  checkFrame,
  checkResources,
  compareCosts,
  editWork,
  emptyTargets,
  markEdit,
  met,
  script,
  trials,
  type Capture,
  type Measured,
} from './p3-measure-cost.js'
import { checkOrder, history, reserve, selectCheck, type Config, type Run } from './p3-measure-ledger.js'
import { windWork } from './p3-measure-preflight.js'

const config: Config = {
  root: '/sample',
  build: 'host',
  node: 'node',
  machine: 'one',
  os: 'os',
  cpu: 'cpu',
  memory: 1,
  platform: 'darwin',
  arch: 'arm64',
}
const complete: Run = { config, started: 'test', status: 'complete' }
test('preflight only adopts a strict improvement on identical equipment and stops at zero or two candidates', () => {
  const baseline = { ...complete, targets: { ...emptyTargets(), colorBytes: 16 } }
  const candidate = {
    ...complete,
    config: { ...config, build: 'new' },
    targets: { ...emptyTargets(), neighbors: 1 },
  }
  const final = { ...complete, config: { ...config, build: 'final' }, targets: emptyTargets() }
  assert.equal(selectCheck([baseline, candidate]), 0)
  assert.equal(selectCheck([baseline, candidate, final]), 2)
  assert.equal(selectCheck([baseline, { ...candidate, status: 'failed' }, final]), 2)
  assert.throws(() => selectCheck([baseline, final, candidate]))
  assert.throws(() => selectCheck([baseline, candidate, final, baseline]))
  assert.throws(() =>
    selectCheck([baseline, { ...candidate, config: { ...candidate.config, cpu: 'other' } }]),
  )
  assert.throws(() => selectCheck([baseline, { ...candidate, status: 'running' }]))
  assert.throws(() => selectCheck([{ ...baseline, targets: undefined }]))
})

test('eight ordered trials share the frozen build and never replenish a failed or pending slot', () => {
  const runs = trials.map((trial) => ({ ...complete, trial }))
  assert.deepEqual(
    trials.map((r) => [r.subject, r.api, r.mode].join('/')),
    [
      'B04/webgl2/full',
      'B04/webgl2/partial',
      'B04/webgpu/full',
      'B04/webgpu/partial',
      'B05/webgl2/full',
      'B05/webgl2/partial',
      'B05/webgpu/full',
      'B05/webgpu/partial',
    ],
  )
  assert.deepEqual(checkOrder(runs.slice(0, 3), config), trials[3])
  assert.equal(checkOrder(runs, config), undefined)
  assert.throws(() => checkOrder([...runs, runs[0]], config))
  assert.throws(() => checkOrder(runs, { ...config, build: 'other' }))
  assert.throws(() => checkOrder([runs[1], runs[0]], config))
  for (const status of ['running', 'failed'] as const)
    assert.throws(() => checkOrder([runs[0], { ...runs[1], status }], config))
})

test('an interruption already has an on-disk identity before the first device operation', async () => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'p3-ledger-'))
  try {
    const local = { ...config, root: temp.path }
    const run = () =>
      reserve(local, 'trial', 0, async () => {
        assert.equal(history(temp.path, 'trial')[0].status, 'running')
        throw Error('device lost')
      })
    await assert.rejects(run(), /device lost/)
    await assert.rejects(run(), /EEXIST/)
    const [attempt] = history(temp.path, 'trial')
    assert.equal(attempt.status, 'failed')
    assert.match(attempt.error!, /device lost/)
  } finally {
    temp.remove()
  }
})

function fixture() {
  const scope = { id: 'preview/B05', generation: 1 }
  const target = 'ship/armor/port',
    face = ['lift', 'cap'] as const
  const edit = { color: '#C47534', offsetX: 0, lift: 0.5, width: 10 }
  const ids = ['hull', target, 'engine', 'radiator', 'cockpit']
  const draws = ids.map((id) => [id, null, id === target ? 'plate' : 'body'])
  const report: ModelObservation = {
    input: {
      cut: {
        scope,
        baseRevision: 0,
        request: 1,
        stamps: [],
        definition: 'test',
        assets: [{ id: 'B05', version: '1' }],
        seed: 42,
        precision: 'cpu64',
        quality: 'full',
      },
      values: { edit, options: {} },
    },
    facts: [
      { path: ['displayInput'], unit: 'exact', value: 1 },
      { path: ['draws'], unit: 'exact', value: draws },
      { path: ['plate'], unit: 'exact', value: [[], [face], [], [0, 1, 2]] },
      { path: ['plate', 'xyz'], unit: 'm', value: [0, 0, 0, 1, 0, 0, 0, 1, 0] },
      { path: ['body'], unit: 'exact', value: [[], [face], [], [0, 1, 2]] },
      { path: ['body', 'xyz'], unit: 'm', value: [0, 0, 0, 1, 0, 0, 0, 1, 0] },
    ],
    parts: ids.map((id) => ({ id, facts: [], shape: 0 })),
    shapes: [[]],
  }
  const cost: NonNullable<Capture['cost']> = {
    fixed: [],
    meshes: [],
    calls: [{ document: 'plate', call: 'lift', use: 'face.extrude@1', action: 'reuse', reads: [] }],
  }
  const capture: Capture = {
    subject: 'B05',
    tick: 1,
    frame: 1,
    revision: 1,
    field: 'color',
    camera: {
      position: [0, 36, 0],
      near: 0.1,
      rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2],
      fov: 2 * Math.atan(0.5),
      iso: 100,
      aperture: 8,
      shutter: 1 / 125,
    },
    sample: {
      hit: { part: target, face, material: undefined },
      pixel: [493, 360],
      relativeX: -6,
      stamp: 2050,
      depth: 0.1 / 29.5,
      expectedDepth: 0.1 / 29.5,
      red: ((196 / 255 + 0.055) / 1.055) ** 2.4,
      triangle: 0,
    },
    times: { accepted: 2, evaluated: 3, ready: 4, submitted: 5, confirmed: 7, readback: 9 },
    image: '',
    sha256: '',
    elapsed: 8,
    writes: [{ label: 'scene.material', bytes: 48, allocation: 1, offset: 0 }],
    geometryBytes: 0,
    cost,
    pose: undefined,
  }
  return { report, capture, cost }
}

test('display identity, source triangle, write sizes, neighboring meshes and disposal are independently checked', () => {
  const { report, capture, cost } = fixture()
  const edits = script('B05')
  const check = (c: Capture) => checkFrame(c, trials[5], 1, report, edits[0])
  const t = emptyTargets()
  const result = check(capture)
  assert.equal(result.latency, 5)
  assert.equal(result.total, 48)
  markEdit(t, edits[0], result, 0)
  assert.ok(met(t))
  assert.throws(() => check({ ...capture, revision: 0 }))
  assert.throws(() => check({ ...capture, camera: { ...capture.camera, rotation: [0, 0, 0, 1] } }))
  assert.throws(() => check({ ...capture, sample: { ...capture.sample!, triangle: 1 } }))
  assert.throws(() => check({ ...capture, sample: { ...capture.sample!, stamp: 2 } }))
  assert.throws(() => check({ ...capture, times: { ...capture.times, submitted: 8 } }))
  assert.throws(() => check({ ...capture, geometryBytes: 48 }))
  const { geometry } = bytes({
    writes: [{ label: 'scene.indices', bytes: 12, allocation: 1, offset: 0 }],
    geometryBytes: 12,
  })
  const work = editWork({ ...cost, meshes: ['plate', 'body'] }, report, edits[2])
  assert.deepEqual([work.neighbors, work.triangles, work.vertices], [1, 2, 6])
  markEdit(t, edits[0], result, geometry)
  markEdit(t, edits[2], work, 0)
  assert.deepEqual(t, { ...emptyTargets(), neighbors: 1, colorBytes: 12 })
  assert.throws(() => checkResources({ allocated: 2, released: 1, remaining: 1 }))
})

test('p95 uses the 29th of 30 samples and reports per-edit and per-allocation-label deltas', () => {
  const full: Measured[] = script('B05').map(({ field }, i) => ({
    field,
    latency: 30 - i,
    generated: 2,
    prototypes: [],
    neighbors: 1,
    evaluations: 4,
    reused: 1,
    vertices: 6,
    triangles: 2,
    geometry: 24,
    total: 24,
    labels: { 'scene.indices': 24 },
  }))
  const partial = full.map((r) => ({
    ...r,
    latency: r.latency * 0.5,
    geometry: 0,
    total: 0,
    labels: {},
  }))
  const result = compareCosts('webgpu', 'B05', full, partial)
  assert.deepEqual(result.p95, { full: 29, partial: 14.5, delta: -14.5 })
  assert.equal(result.pairs, 30)
  assert.equal(result.byField[0].writes[0].delta, -240)
  assert.throws(() => compareCosts('webgpu', 'B05', full, partial.slice(1)))
  assert.throws(() => compareCosts('webgpu', 'B05', full, partial.toReversed()))
})

test('wind excludes initial preparation, retaining three original weight tables while tracking all later volume calls', () => {
  const t = emptyTargets(),
    retained = { bind: 3, weights: 3 }
  const calls = ['part.skin@1', 'part.skin@1', 'part.skin@1', 'volume.surface@1', 'volume.sample@1'].map(
    (use, i) => ({ use, action: 'evaluate' as const, call: String(i), reads: [] }),
  )
  windWork(t, 0, { retained, calls })
  windWork(t, 1, { retained, calls: [] })
  assert.ok(met(t))
  windWork(t, 2, { retained: { bind: 1, weights: 3 }, calls: calls.slice(2) })
  assert.deepEqual(t, { ...emptyTargets(), binds: 2, extractions: 1, resamples: 1 })
  assert.throws(() => windWork(t, 2, { retained: { bind: 2, weights: 1 }, calls: [] }))
})
