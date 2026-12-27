// Check the archived distributions and adoption decisions without a browser or local artifacts.
// The raw replays in the measurement notes additionally validate individual events and pixels.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PNG } from 'pngjs'
import { compare as execution } from '../../../../examples/rendering/execution/measure/audit-v2.mjs'
import { compare as rendering } from '../../../../examples/rendering/execution/measure/audit-v3.mjs'
import { comparisons } from '../../../../examples/rendering/execution/measure/compare-v3.mjs'

const root = (path) => new URL(path, import.meta.url)
const bytes = (path) => readFileSync(root(path))
const read = (path) => JSON.parse(bytes(path))
const hash = (path) => createHash('sha256').update(bytes(path)).digest('hex')
const ex = (name) => read('measurements/' + name + '.json')
const dir = '../../rendering/v3/measurements/'
const rd = (name) => read(dir + name + '.json')
const plan = rd('target'),
  baseline = rd('baseline'),
  screens = rd('screens')
const full = baseline.runs.filter((run) => run.extent === 'full')
const identified = (runs, file) => {
  const matches = runs.filter((r) => r.file === file)
  assert.equal(matches.length, 1, file)
  return matches[0]
}

test('Execution retains the control and applies the target and guard limits to all eight pairs', () => {
  const target = ex('target'),
    changes = ex('changes'),
    control = ex('control')
  assert.deepEqual(target.limits, {
    candidates: 3,
    gain: 5,
    wins: 7,
    tailPercent: 10,
    maxSlow: 1,
    minGuard: -5,
  })
  assert.equal(target.base, changes.base)
  assert.equal(target.controlJournal, control.journal)
  assert(Date.parse(control.end) <= Date.parse(target.time))
  const candidates = Object.keys(changes.candidates)
  assert.equal(candidates.length, target.limits.candidates)
  let last = Date.parse(target.time)
  const adopted = []
  for (const name of ['control', ...candidates]) {
    const trial = ex(name)
    if (name !== 'control') assert(last <= Date.parse(trial.start))
    last = Math.max(last, Date.parse(trial.end))
    assert.deepEqual(trial.trees, { A: target.base, B: changes.candidates[name]?.tree ?? target.base })
    assert.deepEqual(trial.invariants, control.invariants)
    assert.deepEqual(trial.guards, target.guards)
    assert.deepEqual(Object.keys(trial.results), Object.keys(control.results))
    for (const result of Object.values(trial.results)) assert.deepEqual(execution(result.rows), result)
    if (name === 'control') {
      assert.equal(trial.timingPass, null)
      continue
    }
    assert.equal(trial.primary, target.primary)
    const primary = trial.results[trial.primary]
    const passed = primary.primary && trial.guards.every((k) => trial.results[k].guard)
    assert.equal(trial.timingPass, passed)
    if (passed) adopted.push(name)
  }
  assert.deepEqual(adopted, ['candidate3'])
  assert(last <= Date.parse(baseline.runs[0].start))
})

function checkRun(run, image) {
  const { counts, summary, files, anomalies } = run
  for (const [key, n] of [
    ['first', 4],
    ['later', 120],
  ]) {
    const { total, valid, missing } = counts[key]
    assert.equal(total, n)
    assert.equal(valid + Object.values(missing).reduce((a, b) => a + b, 0), n)
    for (const field of ['idleMs', 'submitMs']) assert.equal(summary[key + '.' + field].n, n)
    assert.equal(summary[key + '.gpu']?.n ?? 0, valid)
  }
  assert.equal(run.timerPass, counts.later.valid >= plan.minValidDeviceTimes)
  for (const row of anomalies) assert(Object.values(row).every((n) => n === 0))
  assert.equal(image.file, run.file)
  assert.equal(image.api, run.api)
  assert.equal(files.masks, image.regionsSha256)
  assert.equal(run.maxAge, image.maxAge)
  assert.equal(run.windLag, image.windLag)
  assert.deepEqual(run.completed, image.completion)
  assert(image.native)
}

test('Rendering compares every baseline twice without converting missing device samples to zero', () => {
  for (const [file, sha] of Object.entries(plan.evidence)) assert.equal(hash(dir + file), sha, file)
  assert.equal(baseline.runs.length, 74)
  assert.equal(full.length, 32)
  assert.deepEqual(
    screens.pairs.map(({ mode, left, right }) => [mode, left, right]),
    comparisons(),
  )
  for (const run of full) checkRun(run, screens.inputs[run.file])
  for (const { mode, left, right, summary, missing, absent } of screens.pairs) {
    const a = identified(full, left),
      b = identified(full, right)
    assert.equal(a.browser, b.browser)
    assert.deepEqual(missing, [])
    assert.deepEqual(absent, ['wheel'])
    assert(summary.complete)
    if (mode === 'code') {
      assert.equal(summary.all.max, 0)
      assert.equal(a.history, b.history)
      assert.equal(summary.pass, true)
    } else assert.equal(summary.pass, null)
  }
  for (const [api, valid] of [
    ['webgpu', 1920],
    ['webgl2', 11],
  ]) {
    const rows = full.filter((run) => run.api === api)
    assert.equal(rows.length, 16)
    assert.equal(
      rows.reduce((n, r) => n + r.counts.later.valid, 0),
      valid,
    )
  }
})

function imagePass(mode, image) {
  const { reference: a, candidate: b, summary: q, regions } = image
  const { still, motion, p99, extraAge, extraWindLag } = plan.image[mode]
  assert.deepEqual(regions.absent, ['wheel'])
  assert.equal(q.complete, a.native && b.native && regions.missing.length === plan.image.maxMissing)
  if (!q.complete || q.still.mean > still || q.motion.mean > motion) return false
  if (mode === 'code')
    return (
      q.sameSchedule && a.windLag === b.windLag && Math.max(q.still.p99, q.motion.p99, q.all.p99) <= p99
    )
  return (
    q.maxExtraAge <= extraAge &&
    a.windLag !== null &&
    b.windLag !== null &&
    b.windLag - a.windLag <= extraWindLag
  )
}

test('Each rendering trial uses one change, the original controls and four distinct ordered pairs', () => {
  assert.equal(plan.plan.length, plan.trialLimit)
  const sessions = new Set(),
    runs = new Set()
  let last = Date.parse(plan.at)
  const adopted = []
  for (const { id, type, variable, to } of plan.plan) {
    const trial = rd(id),
      ledger = trial.report.runs
    assert.equal(trial.mode, type)
    assert.equal(trial.tag, id)
    assert.deepEqual(
      trial.pairs.map(({ cost, order }) => cost.api + ' ' + order),
      plan.orders,
    )
    const initial = {
      hz: plan.hz,
      parts: plan.parts,
      width: plan.size[0],
      height: plan.size[1],
      views: plan.views,
    }
    assert.deepEqual(trial.settings.A, initial)
    assert.deepEqual(trial.settings.B, type === 'code' ? initial : { ...initial, [variable]: to })
    for (const run of ledger) {
      assert(last <= Date.parse(run.start))
      last = Date.parse(run.end)
      assert(last > Date.parse(run.start))
      assert(!sessions.has(run.key.session) && !runs.has(run.key.run))
      sessions.add(run.key.session)
      runs.add(run.key.run)
    }
    for (const { cost, image, order, start, end } of trial.pairs) {
      const a = identified(ledger, cost.A),
        b = identified(ledger, cost.B)
      const [first, second] = order === 'AB' ? [a, b] : [b, a]
      assert.equal(start, Date.parse(first.start))
      assert(Date.parse(first.end) <= Date.parse(second.start))
      assert.equal(end, Date.parse(second.end))
      assert.deepEqual(a.config, trial.settings.A)
      assert.deepEqual(b.config, trial.settings.B)
      const source = identified(full, cost.api + '-reference-1.json')
      assert.deepEqual(a.adapter, source.adapter)
      assert.equal(a.browser, source.browser)
      assert.equal(a.history, source.history)
      assert.equal(a.files.png, source.files.png)
      assert.equal(image.reference.sha256, screens.inputs[source.file].sha256)
      checkRun(a, image.reference)
      checkRun(b, image.candidate)
      assert.deepEqual(rendering(a, b, type), cost)
      assert.equal(
        cost.wallPass,
        cost.gain >= plan.minimumP50GainPct && cost.tail <= plan.maximumP95IncreasePct,
      )
      assert.equal(imagePass(type, image), image.summary.pass)
    }
    const passed = trial.pairs.every(
      ({ cost, image }) => cost.wallPass && cost.timerPass && image.summary.pass,
    )
    assert.equal(trial.passed, passed)
    if (passed) adopted.push(id)
  }
  assert.deepEqual(adopted, [])
})

test('The shader experiment narrows cross-API errors without changing the original acceptance criteria', () => {
  const data = rd('r3-api'),
    trial = rd('r3')
  assert.equal(data.length, 4)
  for (const order of ['AB', 'BA']) {
    const [original, experiment] = ['A', 'B'].map((side) =>
      data.find((p) => p.order === order && p.side === side),
    )
    for (const p of [original, experiment]) {
      assert.equal(p.mode, 'api')
      assert.equal(p.summary.pass, null)
      assert.deepEqual(p.missing, [])
      for (const frame of [p.reference, p.candidate]) {
        const pair = trial.pairs.find((item) => item.order === order && item.cost.api === frame.api)
        assert.deepEqual(frame, p.side === 'A' ? pair.image.reference : pair.image.candidate)
      }
    }
    assert(experiment.summary.all.mean < 0.02 * original.summary.all.mean)
    assert.equal(experiment.summary.all.p99, 1)
    assert.equal(
      trial.pairs.find((p) => p.order === order && p.cost.api === 'webgl2').image.summary.pass,
      false,
    )
  }
  const records = rd('r3-stages').summaries
  assert.equal(records.length, 8)
  for (const sample of records) {
    assert.equal(sample.n, 345)
    assert.equal(sample.vsWebGPUBase.maskDifferences, 0)
    if (sample.side === 'A') assert.equal(sample.vsOwnBase.changed, 0)
    if (sample.tap === '300.next.z') assert.equal(sample.count1024, sample.side === 'A' ? 345 : 0)
    if (sample.side === 'B')
      assert.equal(
        sample.vsWebGPUBase.changed,
        sample.api === 'webgl2' && sample.tap === '300.gradient.z' ? 135 : 0,
      )
  }
})

test('The original per-device footprints reproduce the residual gradient on the 345 visible samples', async () => {
  const { referenceCells } =
    await import('../../../../examples/rendering/execution/measure/gravel-reference.ts')
  const { point, seed, rows } = rd('r3-gradient')
  assert.equal(rows.length, 345)
  const locations = new Set()
  let different = 0,
    worst = 0
  for (const [frame, x, y, px, py, pz, widthGPU, widthGL, nextZ, gpu, gl] of rows) {
    locations.add([frame, x, y].join('/'))
    assert.equal(widthGPU === widthGL, gpu === gl)
    if (gpu !== gl) different++
    worst = Math.max(worst, Math.abs(gpu - gl))
    for (const [width, observed] of [
      [widthGPU, gpu],
      [widthGL, gl],
    ]) {
      const expected = referenceCells({ ...point, place: [px, py, pz], width }, seed)
      assert(Math.abs(expected.next[2] - nextZ) <= 1e-5)
      assert(Math.abs(expected.gradient[2] - observed) <= 1e-5)
    }
  }
  assert.equal(locations.size, 345)
  assert.equal(different, 135)
  const probe = rd('r3-stages').summaries.find(
    (r) => r.scene === 'reference' && r.side === 'B' && r.api === 'webgl2' && r.tap === '300.gradient.z',
  )
  assert.equal(worst, probe.vsWebGPUBase.max)
})

test('The archived raw PNGs include the 103-step red difference and the corrected sample', () => {
  const { frame, x, y, channel, error } = rd('r3-api')[0].summary.all.peak
  assert.deepEqual([frame, x, y, channel, error], [6, 263, 140, 0, 103])
  const samples = ['webgpu-base', 'webgl2-base', 'webgl2-r3'].map((name) => {
    const png = PNG.sync.read(bytes(dir + 'frames/' + name + '-' + frame + '.png'))
    assert.deepEqual([png.width, png.height], plan.size)
    const offset = (y * png.width + x) * 4
    return [...png.data.subarray(offset, offset + 3)]
  })
  assert.deepEqual(samples, [
    [160, 133, 105],
    [57, 51, 43],
    [160, 133, 105],
  ])
  assert.equal(Math.abs(samples[0][channel] - samples[1][channel]), error)
})
