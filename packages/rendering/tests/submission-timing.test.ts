import assert from 'node:assert/strict'
import { test } from 'node:test'
import { timingCapacity } from '../src/device/observe'
import { Timer } from '../src/device/webgl2/timer'
import { createTimer } from '../src/device/webgpu/timer'
import { measuredFrame } from '../src/device/shared/timing'
import type { TimingObservation } from '../src/device/types'

const extension = { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2, QUERY_COUNTER_BITS_EXT: 3 }
function queries(nanoseconds = 1000, capacity?: number) {
  const events: TimingObservation[] = []
  const ready = new Set<number>()
  let disjoint = false
  let started = 0
  const gl = {
    QUERY_RESULT_AVAILABLE: 4,
    createQuery: () => ++started,
    beginQuery() {},
    endQuery() {},
    deleteQuery() {},
    getQueryParameter: (id: number, key: number) => (key === 4 ? ready.has(id) : nanoseconds * id),
    getParameter: () => disjoint,
  } as unknown as WebGL2RenderingContext
  const timer = new Timer(gl, extension, (o) => events.push(o), capacity)
  return {
    timer,
    events,
    ready,
    started: () => started,
    disjoint: () => {
      disjoint = true
    },
    draw(frame: number) {
      timer.begin(frame)
      timer.pass('a', () => {})
      timer.pass('b', () => {})
      timer.end()
    },
  }
}

test('WebGL observation measures every submission whole and drains late queries by original id', async () => {
  const { draw, started, timer, events, ready } = queries()
  draw(31)
  draw(32)
  assert.equal(started(), 2)
  ready.add(2)
  timer.result(true)
  ready.add(1)
  timer.result(true)
  await Promise.resolve()
  assert.deepEqual(
    events.map((o) => [o.frame, o.gpu]),
    [
      [32, 0.002],
      [31, 0.001],
    ],
  )
  assert.equal(timer.result(true)?.frame, 32)
  assert.ok(events.every((o) => o.passes.every((p) => p.milliseconds === null)))
})

test('A WebGL elapsed counter beyond collection is diagnostic only and cannot be reused', async () => {
  const { draw, timer, ready, events } = queries(1e12)
  draw(41)
  ready.add(1)
  assert.equal(timer.result(true), null)
  await Promise.resolve()
  assert.equal(events.length, 1)
  const [item] = events
  assert.equal(item.frame, 41)
  assert.equal(item.gpu, null)
  assert.equal(item.missing, 'range')
  assert.equal(item.elapsed?.nanoseconds, 1e12)
  assert.equal(item.elapsed?.passCount, 2)
  assert.ok(item.elapsed!.collectionMs >= 0 && item.elapsed!.collectionMs < 1e6)
  assert.equal(timer.result(true), null)
})

test('Timing capacity admits delayed receipts without reusing old submissions or waiting', async () => {
  assert.equal(timingCapacity(), 4)
  for (const n of [1, 16, 64]) assert.equal(timingCapacity(n), n)
  for (const n of [0, -1, 3.2, 65, NaN, Infinity]) assert.throws(() => timingCapacity(n), RangeError)
  const { draw, timer, ready, events, started } = queries(1000, 16)
  for (let i = 1; i <= 17; i++) draw(i)
  assert.equal(started(), 16)
  for (let i = 16; i >= 1; i--) {
    ready.add(i)
    timer.result(true)
  }
  await Promise.resolve()
  assert.equal(events.length, 17)
  assert.equal(events[0].missing, 'saturated')
  assert.equal(events[0].frame, 17)
  for (let i = 1; i <= 16; i++) {
    assert.equal(events[i].frame, 17 - i)
    assert.equal(events[i].gpu, (17 - i) / 1000)
  }
  timer.dispose()
})

test('Four pending WebGL queries are invalidated even if none are ready, the fifth stays saturated', async () => {
  const { draw, disjoint, timer, events } = queries()
  for (let i = 1; i <= 5; i++) draw(i)
  // A capture-only encoder has no timed pass and must not create another sample.
  timer.begin(6)
  timer.end()
  disjoint()
  timer.result(true)
  timer.dispose()
  await Promise.resolve()
  assert.deepEqual(
    events.map((o) => [o.frame, o.missing]),
    [
      [5, 'saturated'],
      [1, 'disjoint'],
      [2, 'disjoint'],
      [3, 'disjoint'],
      [4, 'disjoint'],
    ],
  )
})

test('Missing or malformed intervals fail, empty draws are excluded and wall tolerance is inclusive', () => {
  const frame = (stamps: bigint[]) => measuredFrame(1, ['a'], stamps, 10)
  assert.equal(frame([1n]), null)
  assert.equal(frame([0n, 10n]), null)
  assert.equal(frame([10n, 9n]), null)
  assert.equal(frame([1n, 10350001n])?.gpu, 10.35)
  assert.equal(frame([1n, 10351001n]), null)
  assert.equal(measuredFrame(1, ['a', 'b'], [1n, 4000001n, 2000001n, 6000001n], 10)?.gpu, 6)
  assert.equal(measuredFrame(1, ['a', 'b'], [1n, 4000001n], 10, undefined, new Set([1]))?.gpu, 4)
})

test('WebGPU observations survive reverse map order, aborted maps, unsupported and lost devices', async () => {
  const events: TimingObservation[] = []
  const maps: PromiseWithResolvers<void>[] = []
  const results = [
    [1n, 1001n],
    [1n, 2001n],
    [0n, 0n],
    [1n, 3000000000000n],
  ]
  const gpu = {
    createBuffer: () => {
      let index: number
      return {
        mapAsync: () => {
          index = maps.push(Promise.withResolvers<void>()) - 1
          return maps[index].promise
        },
        getMappedRange: () => new BigUint64Array(results[index]).buffer,
        unmap() {},
      }
    },
    createQuerySet: () => ({}),
  } as unknown as GPUDevice
  const opts = { buffers: 2, onTiming: (o: TimingObservation) => events.push(o) }
  const timer = createTimer(gpu, true, opts)
  function run(frame: number, source = timer) {
    source.begin(frame)
    source.pass('sky')
    source.submitting()
    return source.collect()
  }
  const a = run(31)
  const b = run(32)
  await run(33)
  maps[1].resolve()
  await b
  maps[0].resolve()
  await a
  assert.equal(timer.latest?.frame, 32)
  assert.equal(events.find((e) => e.frame === 32)?.originNs, '1')
  for (const i of [2, 3, 4, 5]) {
    const job = run(i + 32)
    if (i === 5) timer.lost()
    if (i >= 4) maps[i].reject(Error('map failed'))
    else maps[i].resolve()
    await job
  }
  await run(38, createTimer(gpu, false, opts))
  await Promise.resolve()
  assert.deepEqual(
    events.map((o) => [o.frame, o.missing ?? o.gpu]),
    [
      [33, 'saturated'],
      [32, 0.002],
      [31, 0.001],
      [34, 'incomplete'],
      [35, 'range'],
      [36, 'incomplete'],
      [37, 'lost'],
      [38, 'unsupported'],
    ],
  )
})

test('one elapsed query covers shared work and both views without nesting', async () => {
  const q = queries()
  const { query } = q.timer.group(() => {
    q.draw(30)
    q.draw(31)
    q.draw(32)
  })
  assert.equal(q.started(), 1)
  q.ready.add(1)
  q.timer.result(true)
  await Promise.resolve()
  assert.deepEqual(
    q.events.map((e) => [e.frame, e.elapsed?.passCount]),
    [[query, 6]],
  )
  assert.equal(q.timer.result(true), null)
})
test('display timings merge by accepted order and clock origin', async () => {
  const { displayTrace } = await import('../src/device/display')
  const trace = displayTrace()
  const cost = trace.accept(7, [
    { submission: 12, view: null },
    { submission: 13, view: 'B' },
    { submission: 15, view: 'A' },
  ])
  const reply = (frame: number, ns: number) =>
    trace.observe({
      frame,
      originNs: String(ns),
      gpu: 2,
      passes: [{ label: 'shade', begin: 0, end: 2, milliseconds: 2 }],
    })
  reply(15, 4000000)
  reply(13, 2000000)
  reply(13, 3000000)
  assert.equal(cost.gpu, null)
  reply(12, 1000000)
  assert.equal(cost.gpu, 5)
  assert.deepEqual(Object.keys(cost.passes), ['shared/shade', 'B/shade', 'A/shade'])
  const lost = trace.accept(8, [{ submission: 18, view: 'A' }])
  trace.observe({ frame: 18, gpu: null, missing: 'lost', passes: [] })
  assert.equal(lost.missing, 'lost')
  assert.equal(lost.gpu, null)
})

test('live display expires complete groups and keeps late or orphan replies out of later samples', async () => {
  const { displayTrace } = await import('../src/device/display')
  let t = 0
  const trace = displayTrace(() => t)
  const costs = Array.from({ length: 129 }, (_, i) =>
    trace.accept(i, [
      { submission: 2 * i, view: null },
      { submission: 2 * i + 1, view: 'A' },
    ]),
  )
  assert.equal(costs[0].missing, 'expired')
  assert.equal(costs[1].missing, 'pending')
  const reply = (frame: number) => trace.observe({ frame, passes: [], gpu: 1 })
  reply(0)
  reply(800)
  t = 5000
  reply(2)
  assert.equal(costs.at(-1)!.missing, 'expired')
  assert.deepEqual(trace.anomalies, { duplicate: 0, late: 2, orphan: 1 })
  const group = trace.accept(
    130,
    [
      { submission: 900, view: null },
      { submission: 901, view: 'A' },
    ],
    -1,
  )
  reply(-1)
  reply(-1)
  assert.equal(group.gpu, 1)
  assert.equal(trace.anomalies.duplicate, 1)
  trace.close()
})
