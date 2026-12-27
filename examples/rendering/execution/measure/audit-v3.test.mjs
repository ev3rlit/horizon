import assert from 'node:assert/strict'
import test from 'node:test'
import { checkFrame, compare } from './audit-v3.mjs'
import { pairOrder } from './assess-v3.mjs'
import { visits } from './report-v3.mjs'

const key = { run: 'batch', session: 'X', generation: 1 }
const size = [320, 180]
function receipt() {
  const individual = [
    {
      ...key,
      submission: 15,
      view: 'eye0',
      order: 0,
      seq: 1,
      display: 'yardDisplay',
      displayGeneration: 1,
      gpu: 10.35,
    },
  ]
  return {
    individual,
    seq: 1,
    through: 16667,
    tick: 2,
    revision: 3,
    drift: 0.033334,
    submissions: [15],
    timed: 15,
    lastGpu: 10.35,
    gpu: 10.35,
    missing: null,
    idleMs: 10,
    submitMs: 3,
    renderSize: size,
    outputSize: size,
  }
}

test('A measurement cannot borrow time from another submission, device, or display', () => {
  const seen = new Set()
  checkFrame(receipt(), key, size, seen)
  assert.throws(() => checkFrame(receipt(), key, size, seen))
  for (const bad of [
    { submission: 16 },
    { session: 'Y' },
    { generation: 2 },
    { displayGeneration: 2 },
    { view: 'eye1' },
    { seq: 2 },
    { gpu: 10.351 },
    { missing: 'lost' },
  ]) {
    const f = receipt()
    Object.assign(f.individual[0], bad)
    assert.throws(() => checkFrame(f, key, size, new Set()))
  }
  const multi = receipt()
  multi.individual.push({ ...multi.individual[0], submission: 16, order: 1 })
  multi.individual[0].view = 'shared'
  multi.submissions.push(16)
  multi.timed = 16
  assert.throws(() => checkFrame(multi, key, size, new Set()))
  checkFrame({ ...multi, missing: 'multiple', gpu: null }, key, size, new Set())
})

test('Device reliability and wall time have independent gates for each order', () => {
  const config = { width: 320, height: 180, hz: 60, parts: 1 }
  const run = (session, p50, p95, timerPass) => ({
    extent: 'full',
    api: 'webgpu',
    browser: 'test',
    adapter: {},
    key: { run: session, session },
    config,
    history: 'same',
    summary: { 'later.idleMs': { p50, p95 } },
    timerPass,
  })
  const a = run('A', 10, 20, true)
  const b = run('B', 9.5, 22, false)
  const result = compare(a, b, 'code')
  assert.equal(result.wallPass, true)
  assert.equal(result.timerPass, false)
  assert.equal(compare(a, run('C', 9.5, 22.001, true), 'code').wallPass, false)
  assert.throws(() => compare(a, { ...b, history: 'other' }, 'code'))
  assert.throws(() => compare(a, a, 'code'))
  const resized = { ...b, config: { ...config, probeSize: 64 } }
  assert.equal(compare(a, resized, 'settings').wallPass, true)
  assert.throws(() => compare(a, b, 'settings'))
  assert.throws(() => compare(a, { ...resized, config: { ...resized.config, hz: 30 } }, 'settings'))
})

test('The recorded visits prove which browser ran first and cannot cross sessions', () => {
  const run = (file) => ({ file, key: { ...key, session: file }, api: 'webgpu', setting: 'reference' })
  const runs = { A: run('a'), B: run('b') }
  const rows = (side, t) => {
    const { file, api, setting, key } = runs[side]
    const row = { file, api, scene: 'day', params: [setting, 'full'] }
    return [
      { ...row, event: 'start', time: new Date(t).toISOString() },
      { ...row, ...key, event: 'complete', time: new Date(t + 10).toISOString() },
    ]
  }
  const log = [...rows('B', 5), ...rows('A', 20)]
  assert.deepEqual(pairOrder(log, runs, 'BA'), { start: 5, end: 30 })
  assert.throws(() => pairOrder(log, runs, 'AB'))
  assert.throws(() => pairOrder([...rows('A', 0), ...rows('B', 5)], runs, 'AB'))
  assert.throws(() => pairOrder(log.slice(1), runs, 'BA'))
  log[1].session = 'a'
  assert.throws(() => pairOrder(log, runs, 'BA'))
})

test('A repeated browser, a partial row and concurrent GPU visits cannot count as separate rounds', () => {
  const rows = (id, t) => {
    const row = { file: id + '.json', api: 'webgpu', scene: 'gravel', params: ['base', '300.turn[0].x'] }
    return [
      { ...row, event: 'start', time: new Date(t).toISOString() },
      {
        ...row,
        run: id,
        session: id,
        generation: 1,
        event: 'complete',
        time: new Date(t + 10).toISOString(),
      },
    ]
  }
  const first = rows('webgpu-300.turn[0].x', 0)
  const second = rows('B', 20)
  assert.equal(visits([...first, ...second]).length, 2)
  const refused = { ...second[0], event: 'conflict', pid: '29011' }
  assert.equal(visits([...first, refused, ...second]).length, 2)
  assert.throws(() => visits([...first, { ...refused, session: 'active' }]))
  assert.throws(() => visits([first[0], refused, first[1], ...second]))
  assert.throws(() => visits([...first, ...rows('B', 5)]))
  assert.throws(() => visits([...first, second[0]]))
  assert.throws(() => visits([...first, second[0], { ...second[1], session: first[1].session }]))
})
