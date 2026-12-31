// Small actual recordings exercise both the collector and its rejection paths.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { summarize, dist, profile } from './ledger.mjs'
import { traced } from './stages.mjs'
const data = (path) => JSON.parse(gunzipSync(readFileSync(new URL(path + '.json.gz', import.meta.url))))
const tower = () => data('raw/V0/standalone-webgpu-tower-fhd-V-1-timing-720')
test('A preparing frame is counted in cold time, not in V receiver evidence', () => {
  const report = summarize(tower())
  assert(report.valid)
  assert.equal(report.display, 'unknown')
  assert.equal(report.strict, 'unselected-startup')
  const { observe, selected, candidates, published } = report.events
  assert(observe.first[0] > 1 && observe.first[0] < selected.first[0])
  assert(candidates.first[0] > selected.first[0] && published.first[0] > candidates.first[0])
  assert(report.phases.every((p) => p.rows === 720 && p.done === 720))
})
test('A missing input, repeated receipt, invalid clock or overwritten epoch cannot pass', () => {
  const r = tower()
  for (const corrupt of [
    (a) => a.raw.rows.pop(),
    (a) => {
      a.raw.rows[24] = a.raw.rows[23]
    },
    (a) => (a.raw.rows[28].done = NaN),
    (a) => a.raw.rows[22].completion.epoch++,
  ]) {
    const broken = structuredClone(r)
    corrupt(broken)
    const row = summarize(broken)
    assert(!row.valid && row.errors.length > 0)
    assert(row.phases.every((p) => p.fps === null))
  }
})
test('Delayed samples belong to their own submission and device. Missing timing is unknown.', () => {
  const timing = {
    submission: 1,
    deviceGeneration: 1,
    gpu: 1,
    passes: [{ label: 'lighting.filter1', milliseconds: 1, begin: 0, end: 1 }],
  }
  const stats = { epoch: 1, steps: ['lighting.filter1'], submitted: 1 }
  const run = (t) =>
    profile({
      start: 0,
      rows: [
        { stats, submit: 1 },
        { stats: { epoch: 1, submitted: 2, steps: [], timing: t }, submit: 2 },
      ],
    }).stageTimes.filter
  assert.equal(run(timing).n, 1)
  assert.deepEqual(run({ ...timing, deviceGeneration: 3 }), dist([]))
  assert.equal(run({ ...timing, gpu: null }).p95, null)
  assert.equal(dist(Array.from({ length: 719 }, (_, i) => i + 1)).p95, 684)
})
test('A demand with no admitted work has no published support. Specular remains independent.', () => {
  const dry = traced(data('lab/V0/webgl2-tower-fhd-V-track'))
  assert(dry.demanded > 0 && dry.events.admit.count === 0 && dry.events.bound.count === 0)
  assert.equal(dry.split, null)
  const r = data('lab/V0/webgpu-tower-fhd-V-track')
  const x = traced(r)
  assert(x.last.high > 0)
  assert(x.split.groups.zero[0] > 0 && x.split.groups.zero[0] === x.split.groups.zero[1])
  r.data.split.groups.zero[2] = 1
  assert.throws(() => traced(r), /diffuse without support/)
})
test('A switched light or mismatching frame cannot be claimed as the same camera', () => {
  const x = data('lab/V0diag/webgpu-tower-fhd-V-controls')
  assert.equal(traced(x).directStable, true)
  x.data.solarAndLamps[1] = 'stale'
  assert.throws(() => traced(x))
  x.data.solarAndLamps[1] = x.data.solarAndLamps[0]
  x.data.frame.viewKey = 'changed'
  assert.throws(() => traced(x))
})

import { verifyOriginal } from './original-summary.mjs'
import { checkContact } from './contact.mjs'

test('A01 is independently replayable, and cannot substitute a duplicate submission or resized lighting', () => {
  const sample = data('raw/A01-A01/webgpu-tower-fhd-1')
  assert.equal(verifyOriginal(sample).phases.length, 4)
  for (const patch of [
    (r) => r.raw.rows[700].grids.lighting[1]--,
    (r) => r.raw.rows[12].completion.submission--,
    (r) => (r.raw.rows[13].sourceKey = 'another-frame'),
    (r) => (r.summary.segments[0].completed.fps = 999),
  ]) {
    const bad = structuredClone(sample)
    patch(bad)
    assert.throws(() => verifyOriginal(bad))
  }
})
test('Contact contrast rejects backface leaks, loss of visible front reflections, and unrelated sources', () => {
  const room = (x) =>
    JSON.parse(readFileSync(new URL('room/' + x + '/webgpu-moments.json', import.meta.url)))
  const base = room('V0'),
    next = room('C2')
  assert.equal(checkContact(base, base).status, 'fail')
  assert.equal(checkContact(base, room('C1pixel')).gates.front, false)
  assert.equal(checkContact(base, next).status, 'pass')
  next.data.journal[0].nearBack[0] = 10
  assert.equal(checkContact(base, next).status, 'fail')
  next.data.journal[0].cells[0].position[0] += 1
  assert.throws(() => checkContact(base, next))
})

import { measureBounds } from './bounds.mjs'
test('Whole GPU times stay with the originating projection even across the handoff. A whole query never yields per-pass durations', () => {
  const cold = data('raw/V0/standalone-webgl2-tower-fhd-V-1-timing-720')
  const bounds = measureBounds(cold)
  assert(bounds.valid)
  assert.equal(bounds.selected, 2591)
  assert.equal(bounds.whole, 1346)
  assert.equal(bounds.requestQueries, bounds.whole)
  assert(bounds.noWork.p50 > 14 && bounds.withWork.p50 > bounds.noWork.p50)
  assert.equal(bounds.admittedFrames, 0)
  assert.equal(bounds.boundFrames, 0)
  assert(bounds.duplicates > 0)
  cold.raw.rows[1].stats.submitted = cold.raw.rows[0].stats.submitted
  assert.throws(() => measureBounds(cold), /collision/)
})
test('A real permit with a broken job estimate or an out-of-order GPU clock is refused', () => {
  const basin = data('raw/V0/standalone-webgl2-basin-fhd-V-1-timing-720')
  const b = measureBounds(basin)
  assert(b.valid && b.boundFrames > 0 && b.admittedFrames > 0)
  const job = basin.raw.rows.find((r) => r.stats.admitted > 0)
  job.stats.budget.allowed = 0
  assert.throws(() => measureBounds(basin))
  basin.raw.rows.find((r) => r.stats.timing?.gpu != null).stats.timing.gpu = -1
  assert.throws(() => measureBounds(basin), /GPU clock/)
})

test('Only one maintenance stage can spend each clean foreground observation', () => {
  const run = data('raw/C5/standalone-webgl2-basin-fhd-V-1-timing-720')
  const b = measureBounds(run)
  assert.equal(b.isolated.credits, 690)
  assert.equal(b.publications, 72)
  const rows = run.raw.rows
  const i = rows.findIndex((r) => r.stats.admitted && r.stats.budget?.basis)
  assert(i > 1)
  rows[i].stats.admitted++
  assert.throws(() => measureBounds(run))
  rows[i].stats.admitted--
  rows[i - 1].stats.timing.passes.push({ label: 'lighting.filter', milliseconds: null })
  assert.throws(() => measureBounds(run), /mixed/)
})

import { checkMotion } from './motion-report.mjs'
test('Diagnostic motion matches both moving films and accepts no substitute frame or smaller hit mask', () => {
  const x = data('movement/V0pilot/tower-fhd-webgpu-start-V')
  assert.equal(checkMotion(x, x.build).length, 12)
  for (const change of [
    (r) => (r.ledger[1][6] = r.ledger[0][6]),
    (r) => (r.ledger[719][4] = 7.68),
    (r) => r.records[2].reference.pop(),
    (r) => r.records[6].regions.full.valid--,
    (r) => (r.records[3].outside = 1),
    (r) => (r.timeout = true),
    (r) => r.records[9].frame.size[0]--,
  ]) {
    const broken = structuredClone(x)
    change(broken)
    assert.throws(() => checkMotion(broken, x.build))
  }
})

import { allocation, snapshot } from './storage.mjs'
test('Memory comparisons use one live allocation and the heap within the same device interval', () => {
  const r = data('storage/V0/webgpu-basin-fhd')
  const s = r.samples[0]
  const z = snapshot(s)
  assert.equal(z.total, s.before.bytes.buffer + s.before.bytes.texture +
    s.heap.usedSize + s.heap.backingStorageSize)
  const m = allocation(r)
  assert.equal(m.physical, null)
  assert.equal(m.delta, m.peak.total - m.phases.open.peak.total)
  assert.deepEqual(m.missing, [])
  for (const key of ['revision', 'epoch']) {
    const u = structuredClone(s)
    u.after[key]++
    assert.throws(() => snapshot(u))
    u.agreed = false
    assert.equal(snapshot(u), null)
  }
  for (const corrupt of [
    (x) => x.samples[8].after.bytes.texture++,
    (x) => x.samples[8].before.returned++,
    (x) => x.samples[8].before.native[1]--,
    (x) => x.samples[8].before.source = 'older',
    (x) => x.samples[8].after.errors.push('missed'),
    (x) => x.samples.pop(),
  ]) {
    const u = structuredClone(r)
    corrupt(u)
    assert.throws(() => allocation(u))
  }
})

import { checkTrial } from './repeated.mjs'
import { fixture, hash } from '../03/collect.mjs'
test('A still cannot borrow the layer or input clock from a different attempt', () => {
  const read = (name) => readFileSync(new URL('quality/V0/webgpu/' + name, import.meta.url))
  const spec = fixture.views.find((v) => v.id === 'tower-fhd')
  const score = JSON.parse(read('tower-fhd.json'))
  const records = ['A','B','V'].map((role) => {
    const key = 'receipts/standalone-webgpu-tower-fhd-' + role + '-1-layers.json'
    return {receipt: JSON.parse(read(key)),digest: hash(read(key)),meta: JSON.parse(gunzipSync(read(key+'.gz')))}
  })
  const input = {score,spec,api:'webgpu',build:score.build,trial:1,records,ref:score.inputs.at(-1)}
  const sample = checkTrial(input)
  assert.equal(sample.high,3172)
  assert.equal(sample.proof,null)
  assert(sample.observedMs>2000)
  for (const fail of [
    (x) => x.records[1].meta.trial++,
    (x) => x.records[1].receipt.frame.time -= 1/60,
    (x) => x.records[2].receipt.independentClosure = false,
    (x) => x.score.coverage.visible--,
    (x) => x.records[2].meta.system.scale = 0.5,
    (x) => x.ref = x.records[2].digest,
    (x) => x.records.reverse(),
  ]) {
    const broken = structuredClone(input)
    fail(broken)
    assert.throws(() => checkTrial(broken))
  }
})
