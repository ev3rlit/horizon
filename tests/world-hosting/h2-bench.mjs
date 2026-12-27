// npm run build:core && node --import tsx tests/world-hosting/h2-bench.mjs [core directory] [--observe]
import assert from 'node:assert/strict'
import { arch, cpus, release } from 'node:os'
import { resolve } from 'node:path'
import { performance, PerformanceObserver } from 'node:perf_hooks'
import { setImmediate } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { cash, items, stock } from '../network-counter.ts'
import { buy, shopDefinition, take } from './h2-fixed.ts'

// Only data crosses the build boundary. In particular, the host, planner,
// runtime and spectator view all come from the same measured build.
const root = process.argv[2] ?? 'dist/core'
const { hosting, runtime, world, random } = await import(pathToFileURL(resolve(root, 'public.js')).href)
const seed = 71
const source = 'virtual'
const ids = ['North', 'South']
const fields = [stock, cash, items]
const expected = [6, 12, 2]
const { fragment, project, sale } = shopDefinition(source)
const plan = take(hosting.compileHosting(fragment, project, { sale }))
const declaration = runtime.compile(
  runtime.from(
    project,
    ids.map((id) => world.instance(id, 'Shop', random.seed(seed))),
  ),
)
const rooms = ids.map((roomId) => ({ type: 'store', roomId, seed }))
const warmup = 20
const repeats = 48
const limitNs = 8333000
const span = 100000
const stages = ['direct', 'host', 'replica']

// Optional diagnostics bracket the same trial without timing the assertions.
// The main thread's CPU usage and overlapping GC windows are observations,
// not an attribution of the wall-clock delay to a single cause.
const observe = process.argv[3] === '--observe'
const windows = [],
  collections = []
const observer = observe && new PerformanceObserver((list) => collections.push(...list.getEntries()))
if (observer) observer.observe({ entryTypes: ['gc'] })

function schedule(count, cap) {
  return Array.from({ length: count }, (_, i) => ({
    sample:
      cap && i > 0 ? undefined : { source, seq: i + 1, atUs: cap ? span : ((i + 1) * span) / count },
    seconds: (cap ? (i ? 0 : span) : span / count) / 1e6,
    budget: cap ? { maxSteps: cap } : {},
  }))
}
const cases = Object.entries({
  once: schedule(1),
  ten: schedule(10),
  oneStep: schedule(24, 1),
  hundred: schedule(100),
}).flatMap(([name, calls]) => stages.map((stage) => ({ key: name + '.' + stage, calls, stage })))

function trial({ calls, stage }) {
  const emitted = []
  const onOutput = ({ world, output }) =>
    emitted.push([world.id, output.time, output.name, output.value])
  const direct = stage === 'direct'
  const session = direct && runtime.run(declaration, { onOutput })
  const live = direct && runtime.host(session)
  const group = !direct && take(plan.openGroup(rooms, { onOutput }))
  try {
    const handles = direct && live.list()
    const targets = direct && handles.map((h) => live.entity(h, 'Counter'))
    const members =
      !direct &&
      ids.map((id) => {
        const room = take(group.room(id))
        const player = take(room.commands.join('customer', 'Ada'))
        const request = buy(player, 1, 2)
        const observer = stage === 'replica' && take(room.watch('customer', 'Ada'))
        return { room, player, request, observer, view: observer && hosting.spectatorView(observer) }
      })
    const reports = Array(calls.length)
    let both = 0,
      peak = 0,
      late = 0,
      overrun = 0
    const from = observe && performance.now()
    const cpu = observe && process.threadCpuUsage()
    const start = process.hrtime.bigint()
    if (direct)
      for (let i = 0; i < handles.length; i++) live.post(handles[i], 'purchaseItem', 2, targets[i])
    else for (const m of members) m.reply = take(m.player.exchange(m.request))
    let end = start
    for (let i = 0; i < calls.length; i++) {
      const { seconds, sample, budget } = calls[i]
      const begin = process.hrtime.bigint()
      if (direct) reports[i] = live.advance(seconds, source, budget)
      else {
        reports[i] = take(sample ? group.sample(sample, budget) : group.drain(budget))
        if (stage === 'replica')
          for (const { observer, view } of members) take(view.accept(take(observer.poll(view.after))))
      }
      end = process.hrtime.bigint()
      if (!both && emitted.length === 2) both = Number(end - start)
      const cost = Number(end - begin)
      peak = Math.max(peak, cost)
      if (cost > limitNs) {
        late++
        overrun += cost - limitNs
      }
    }
    const window = Number(end - start)
    const row = [window, both, peak, late, overrun]
    if (observe) {
      const usage = process.threadCpuUsage(cpu)
      row.push(usage.user + usage.system)
      windows.push({ from, to: performance.now(), row })
    }
    // Verify each trial after stopping the clock. Fail fast, never discard a mismatch.
    assert.ok(both > 0)
    assert.deepEqual(
      emitted,
      ids.map((id) => [id, 0, 'supplied', 2]),
    )
    for (const report of reports) assert.deepEqual(direct ? report : report.failures, [])
    if (direct) {
      for (const handle of handles) {
        const { steps, elapsed, pending } = live.inspect(handle)
        assert.deepEqual([steps, elapsed, pending], [12, span, 0])
        assert.deepEqual(
          fields.map((f) => live.read(handle, f)),
          expected,
        )
      }
    } else {
      assert.equal(group.history().length, calls.length)
      for (const { room, player, reply, request, view } of members) {
        assert.deepEqual([reply.kind, reply.step], ['accepted', 1])
        const result = take(player.exchange(request))
        assert.deepEqual(
          [result.kind, result.status, result.inputUs, result.point.positionUs],
          ['final', 'applied', 0, 8333],
        )
        const record = take(room.control.record())
        assert.equal(record.steps.length, 12)
        assert.deepEqual(record.pending, [])
        assert.equal(record.halted, false)
        for (const [i, row] of record.steps.entries()) {
          assert.equal(row.positionUs, Math.round(((i + 1) * 1e6) / 120))
          assert.deepEqual(row.values, expected)
          assert.equal(row.outputs.length, i ? 0 : 1)
        }
        if (view)
          assert.deepEqual(
            fields.map((f) => view.read(f)),
            expected,
          )
      }
    }
    return row
  } finally {
    if (direct) runtime.close(session)
    else take(group.close())
  }
}

const samples = Object.fromEntries(cases.map((c) => [c.key, []]))
for (let r = 0; r < warmup + repeats; r++) {
  const k = r % cases.length
  const order = cases.slice(k).concat(cases.slice(0, k))
  if (Math.floor(r / cases.length) % 2) order.reverse()
  for (const spec of order) {
    const row = trial(spec)
    if (r >= warmup) samples[spec.key].push(row)
  }
}
const columns = ['windowNs', 'bothPublishedNs', 'maxCallNs', 'lateCalls', 'overrunNs']
if (observer) {
  await setImmediate()
  collections.push(...observer.takeRecords())
  observer.disconnect()
  columns.push('threadUs', 'gcOverlap')
  for (const { from, to, row } of windows)
    row.push(
      Number(
        collections.some((entry) => entry.startTime < to && entry.startTime + entry.duration > from),
      ),
    )
}
console.log(
  JSON.stringify({
    environment: {
      node: process.version,
      v8: process.versions.v8,
      release: release(),
      arch: arch(),
      cpu: cpus()[0].model,
    },
    seed,
    hz: 120,
    spanUs: span,
    rooms: ids,
    warmup,
    repeats,
    limitNs,
    columns,
    calls: Object.fromEntries(cases.map((c) => [c.key, c.calls.length])),
    mismatches: 0,
    samples,
  }),
)
