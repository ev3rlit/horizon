// node --import tsx tests/world-hosting/command-bench.mjs [--check|--final|--observe-final]
import assert from 'node:assert/strict'
import { cpus, arch, release } from 'node:os'
import { performance, PerformanceObserver } from 'node:perf_hooks'
import { setImmediate } from 'node:timers/promises'
import { buy, lookup, shop } from './command-fixture.mjs'
import { hz, seed, take } from './fixture.mjs'

const mode = process.argv[2]
assert.ok([undefined, '--check', '--final', '--observe-final'].includes(mode))
const check = mode === '--check'
const focus = mode === '--final' || mode === '--observe-final'
const windows = []
const collections = []
const observer =
  mode === '--observe-final' && new PerformanceObserver((list) => collections.push(...list.getEntries()))
if (observer) observer.observe({ entryTypes: ['gc'] })
const warmup = check ? 0 : 16
const repeats = check ? 0 : focus ? 96 : 32
const steps = 64
const history = 64
const capacity = 64
const batch = 8
const volume = steps * batch
const open = shop({ history, capacity })
const all = [
  { id: 'direct', direct: true, orders: 0 },
  { id: 'hostPost', orders: 0 },
  { id: 'submit', orders: 2 },
  { id: 'watch', orders: 2, watch: true },
  { id: 'roll', orders: volume },
  { id: 'pending', orders: volume, retry: 'pending' },
  { id: 'final', orders: volume, retry: 'final' },
  { id: 'lookup', orders: volume, retry: 'lookup' },
]
const cases = focus ? all.filter((spec) => spec.id === 'final') : all
const samples = Object.fromEntries(cases.map((c) => [c.id, []]))
let control

function trial({ direct = false, orders, watch, retry }) {
  const run = open({ direct })
  const { live, world, ada, host, room } = run
  try {
    const bo = watch && take(room.watch('right', 'Bo'))
    const originals = Array.from({ length: orders }, (_, i) => buy(ada, i + 1))
    const copies =
      retry && originals.map((q) => structuredClone(retry === 'lookup' ? lookup(ada, q) : q))
    const admissions = Array(orders)
    const replies = retry && Array(orders)
    const frames = watch && Array(steps)
    // Both low-volume paths buy twice at t=0. The high-volume paths add
    // 510 domain rejections to turn the history over without new payments.
    const before = observer && performance.now()
    const start = process.hrtime.bigint()
    if (!orders) {
      run.post('purchaseItem', 2)
      run.post('purchaseItem', 2)
    }
    for (let i = 0; i < steps; i++) {
      const begin = i * batch
      const end = Math.min(begin + batch, orders)
      for (let j = begin; j < end; j++) admissions[j] = ada.exchange(originals[j])
      if (retry === 'pending') for (let j = begin; j < end; j++) replies[j] = ada.exchange(copies[j])
      run.step()
      if (retry === 'final' || retry === 'lookup')
        for (let j = begin; j < end; j++) replies[j] = ada.exchange(copies[j])
      if (bo) frames[i] = bo.poll()
    }
    const ns = Number(process.hrtime.bigint() - start)
    if (observer) windows.push([before, performance.now()])

    assert.deepEqual(run.outputs, [
      [0, 'supplied', 2],
      [0, 'supplied', 2],
    ])
    assert.deepEqual(run.state(), [4, 4, 4])
    const snapshot = live.snapshot(world)
    if (!control) {
      assert.ok(direct)
      control = snapshot
    }
    assert.deepEqual(snapshot, control)
    if (ada) {
      const { acceptedThrough, finalizedThrough, retained } = take(host.inspect(ada.scope.participantId))
      assert.deepEqual(
        [acceptedThrough, finalizedThrough, retained.length],
        [orders, orders, Math.min(history, orders)],
      )
    }
    for (let i = 0; i < orders; i++) {
      const result = take(admissions[i])
      assert.equal(result.kind, 'accepted')
      assert.equal(result.sequence, i + 1)
      assert.equal(result.step, Math.floor(i / batch) + 1)
      if (retry) {
        const copy = take(replies[i])
        assert.equal(copy.sequence, i + 1)
        if (retry === 'pending') assert.deepEqual(copy, result)
        else {
          assert.equal(copy.kind, 'final')
          assert.equal(copy.status, i < 2 ? 'applied' : 'rejected')
          if (i >= 2) assert.equal(copy.code, 'supply.insufficient')
        }
      }
    }
    if (bo)
      for (const [i, frame] of frames.entries()) {
        const { packet } = take(frame)
        assert.equal(packet.cursor, i + 1)
        assert.deepEqual(
          packet.fields.map((f) => [f.field, f.value]),
          [['Counter.stock', 4]],
        )
      }
    return ns
  } finally {
    run.close()
  }
}

// Gate timing on equivalence and verify every measured invocation again.
// Rotate through all eight positions in each direction before repeating.
if (focus) trial(all[0])
for (const spec of cases) trial(spec)
for (let i = 0; i < warmup + repeats; i++) {
  const offset = i % cases.length
  const order = cases.slice(offset).concat(cases.slice(0, offset))
  if (Math.floor(i / cases.length) % 2) order.reverse()
  for (const spec of order) {
    const elapsed = trial(spec)
    if (i >= warmup) samples[spec.id].push(elapsed)
  }
}
// GC observation is an independent run. Keep its timing out of the main comparison.
let gcOverlapNs
if (observer) {
  await setImmediate()
  await setImmediate()
  collections.push(...observer.takeRecords())
  observer.disconnect()
  assert.ok(collections.length)
  gcOverlapNs = windows.slice(-repeats).map(([from, to]) => {
    let ms = 0
    for (const { startTime, duration } of collections)
      ms += Math.max(0, Math.min(to, startTime + duration) - Math.max(from, startTime))
    return Math.round(ms * 1e6)
  })
}
const machine = {
  cpu: cpus()[0].model,
  arch: arch(),
  os: release(),
  node: process.version,
  v8: process.versions.v8,
}
console.log(
  JSON.stringify({
    machine,
    seed,
    hz,
    steps,
    history,
    capacity,
    batch,
    cases,
    warmup,
    repeats,
    failures: 0,
    samplesNs: samples,
    gcOverlapNs,
  }),
)
