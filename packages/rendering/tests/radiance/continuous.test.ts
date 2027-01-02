import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inspectCohort, sha, summarizeLedger } from '../../tools/radiance-continuous-ledger'
import { inspectSubmissions, type Submission } from '../../tools/radiance-continuous-check'

function frame(index: number, still = false): Submission {
  const rafMs = 16 * index
  return {
    frame: index + 1,
    tick: still ? 719 : index,
    revision: still ? 720 : index + 1,
    visible: true,
    width: 1920,
    height: 1080,
    rafMs,
    issueMs: rafMs + 1,
    returnMs: rafMs + 3,
    cpuMs: 2,
    estimatedBytes: 8000,
    uploadBytes: still && index > 0 ? 0 : 4,
    heapBytes: index % 60 === 0 ? 128000 : null,
    gpuMs: index < 2 ? null : index - 1,
    gpuFrame: index < 2 ? null : index - 1,
  }
}
const rows = Array.from({ length: 720 }, (_, i) => frame(i))
const shown = rows.map((r) => ({ frame: r.frame, displayId: 300 + r.frame, ms: r.returnMs + 6 }))
const change = (i: number, overrides: Partial<Submission>) =>
  rows.map((row, k) => (i === k ? { ...row, ...overrides } : row))
test('Continuous run: delayed GPU timers belong to their origin tick and RAF is not scanout', () => {
  const s = inspectSubmissions('motion', rows)
  assert.equal(s.display.status, 'display.unknown')
  assert.equal(s.raf.intervalMs.samples, 719)
  assert.equal(s.raf.fps, 62.5)
  assert.equal(s.changes, 719)
  assert.equal(s.gpuMissing, 2)
  assert.equal(s.overall.gpuMs?.p95, 683)
  assert.equal(s.segments?.blackout.gpuMs?.samples, 30)
  assert.equal(s.segments?.blackout.gpuMs?.max, 450)
  assert.equal(s.segments?.after.gpuMs?.samples, 268)
  assert.equal(s.overall.uploadBytes, 2880)
  assert.equal(s.overall.estimatedChange, 0)
  assert.equal(s.overall.heapBytes?.samples, 12)
  const duplicate = inspectSubmissions('motion', change(3, { gpuMs: 1, gpuFrame: 1 }))
  assert.equal(duplicate.duplicateTimers, 1)
  assert.equal(duplicate.gpuMissing, 3)
  const unmeasured = inspectSubmissions(
    'motion',
    rows.map((r) => ({ ...r, gpuMs: null, gpuFrame: null, cpuMs: null })),
  )
  assert.equal(unmeasured.overall.gpuMs, null)
  assert.equal(unmeasured.overall.cpuMs, null)
  assert.equal(unmeasured.gpuMissing, 720)
  const noTimer = inspectSubmissions(
    'motion',
    rows.map((r) => ({ ...r, gpuMs: null })),
  )
  assert.equal(noTimer.gpuMissing, 720)
  assert.equal(noTimer.overall.gpuMs, null)
})

test('Continuous run: reject incomplete input, stale publications, hidden frames and measurement corruption', () => {
  assert.throws(() => inspectSubmissions('motion', rows.slice(0, -1)))
  for (const bad of [
    { width: 1280 },
    { height: 720 },
    { frame: 3 },
    { frame: 6 },
    { tick: 24 },
    { revision: 2 },
    { visible: false },
    { rafMs: 32 },
    { issueMs: 0 },
    { returnMs: 1 },
    { estimatedBytes: -1 },
    { uploadBytes: -1 },
    { cpuMs: NaN },
    { gpuMs: 5, gpuFrame: 1 },
    { gpuFrame: 200 },
    { gpuMs: Infinity },
    { gpuFrame: null },
    { heapBytes: -13 },
  ]) {
    assert.throws(() => inspectSubmissions('motion', change(3, bad)))
  }
})
test('Continuous run: only complete independent display feedback can meet the presentation gate', () => {
  const result = inspectSubmissions('motion', rows, shown)
  assert.equal(result.display.status, 'display.passed')
  const attempts = [
    shown.slice(1),
    shown.map((x, i) => (i === 10 ? shown[9] : x)),
    shown.map((x, i) => ({ ...x, ms: x.ms + i * 3 })),
    shown.map((x, i) => ({ ...x, displayId: x.displayId + Number(i >= 10) })),
  ]
  for (const attempt of attempts)
    assert.equal(inspectSubmissions('motion', rows, attempt).display.status, 'display.failed')
  assert.equal(inspectSubmissions('trace', rows).display.status, 'display.unknown')
})
test('Continuous run: 60 stationary seconds are validated against wall time not the frame count', () => {
  const still = Array.from({ length: 3751 }, (_, i) => frame(i, true))
  assert.throws(() => inspectSubmissions('still', still.slice(0, -1)))
  const s = inspectSubmissions('still', still)
  assert.equal(s.raf.durationMs, 60000)
  assert.equal(s.changes, 0)
  assert.equal(s.overall.uploadBytes, 4)
  assert.equal(s.raf.varianceMs2, 0)
})

test('Continuous ledger: recompute raw samples and reject mixed builds or sessions', () => {
  const still = Array.from({ length: 3751 }, (_, i) => frame(i, true))
  const capture = (api: string, trial: number, kind: string, origin: number) => {
    const input = kind === 'still' ? still : rows
    return {
      api,
      trial,
      kind,
      timeOrigin: origin,
      session: 'session-' + origin,
      build: sha('entry'),
      seed: 703,
      simulationHz: 60,
      view: 'standalone',
      browser: 'test',
      inputHash: sha(JSON.stringify(input.map((r) => r.tick))),
      devicePixelRatio: 1,
      viewport: [1920, 1080],
      canvasCss: [1920, 1080],
      diagnostic: kind === 'trace',
      rows: input,
      trace: kind === 'trace' ? { events: [{ name: 'DrawFrame' }], lost: false } : null,
    }
  }
  const source = capture('webgpu', 1, 'motion', 1)
  for (const change of [
    { viewport: [1920, 1000] },
    { canvasCss: [960, 540] },
    { devicePixelRatio: 2 },
    { seed: 704 },
    { simulationHz: 30 },
    { inputHash: sha('stale') },
    { diagnostic: true },
  ])
    assert.throws(() => summarizeLedger(JSON.stringify({ ...source, ...change })))
  const runs = ['webgpu', 'webgl2'].flatMap((api, i) =>
    ['motion', 'motion', 'motion', 'still'].map((kind, j) =>
      summarizeLedger(JSON.stringify(capture(api, (j % 3) + 1, kind, i * 4 + j + 1))),
    ),
  )
  const diagnostic = summarizeLedger(JSON.stringify(capture('webgl2', 1, 'trace', 9)))
  const report = inspectCohort([...runs, diagnostic])
  assert.equal(report.diagnosticRuns, 1)
  assert.equal(report.runs.length, 8)
  assert.equal(runs[0].ledgerHash, sha(JSON.stringify(source)))
  assert.deepEqual(report.missing, [])
  assert.deepEqual(inspectCohort([...runs.slice(1), diagnostic]).missing, ['webgpu/motion/1'])
  assert.throws(() => inspectCohort([...runs, runs[0]]))
  assert.throws(() => inspectCohort([runs[0], { ...runs[1], session: runs[0].session }]))
  assert.throws(() => inspectCohort([runs[0], { ...runs[1], build: sha('different') }]))
})
