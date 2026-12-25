// node --import tsx tests/composition-aggregation-bench.mjs
import assert from 'node:assert/strict'
import { Session } from 'node:inspector/promises'
import { rows as a } from '../packages/engine/src/composition/index.ts'

const value = a.pipe(
  a.read('input'),
  a.where(a.op('lt', 0, a.field('hp'))),
  a.project({ lane: a.field('lane'), hp: a.field('hp') }),
  a.groupBy(
    { lane: a.field('lane') },
    { n: a.count(), hp: a.sum(a.field('hp')), max: a.max(a.field('hp')) },
  ),
)
const profiler = new Session()
profiler.connect()
const repeats = 24
function measure(run, frames) {
  const times = []
  for (const frame of frames) {
    const start = performance.now()
    run(frame)
    times.push(performance.now() - start)
  }
  times.sort((a, b) => a - b)
  return +((times[times.length / 2 - 1] + times[times.length / 2]) / 2).toFixed(4)
}
async function allocations(run, frames) {
  await profiler.post('HeapProfiler.startSampling', {
    samplingInterval: 16384,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  })
  for (const frame of frames) run(frame)
  const { profile } = await profiler.post('HeapProfiler.stopSampling')
  return Math.round(profile.samples.reduce((n, s) => n + s.size, 0) / frames.length)
}
try {
  for (const [size, groups] of [
    [1000, 10],
    [5000, 100],
  ]) {
    const initial = Array.from({ length: size }, (_, id) => ({
      id,
      lane: Math.floor((groups * id) / size),
      hp: 1 + (id % 100),
    }))
    const full = a.compileQuery({ value }, { fuse: false })
    const fused = a.compileQuery({ value })
    const build = () => {
      const table = a.track(initial)
      const view = fused.materialize(table)
      return { table, view }
    }
    build().table.dispose()
    const buildMs = measure(() => build().table.dispose(), Array(8))
    console.log(JSON.stringify({ size, groups, buildAndDisposeMs: buildMs }))
    for (const [count, spread] of [
      [0, false],
      [1, false],
      [size / 100, false],
      [size / 100, true],
      [size, false],
    ]) {
      // Prepare the host's input outside both timers. Every edit changes HP,
      // including the transition from the final frame to the first.
      const ids = Array.from({ length: count }, (_, i) => (spread ? i * 100 : i))
      const frames = Array.from({ length: repeats }, (_, tick) => {
        const rows = initial.slice()
        const edits = ids.map((id) => {
          const hp = initial[id].hp + tick + 1
          rows[id] = { ...initial[id], hp }
          return { id, patch: { hp } }
        })
        return { rows, edits }
      })
      const { table, view } = build()
      const methods = {
        full: ({ rows }) => full.read(rows),
        fused: ({ rows }) => fused.read(rows),
        indexed: ({ edits }) => {
          table.commit(edits)
          return view.read()
        },
      }
      for (const frame of frames) {
        const expected = methods.full(frame)
        const before = view.statistics()
        assert.deepEqual(methods.fused(frame), expected)
        assert.deepEqual(methods.indexed(frame), expected)
        assert.equal(view.statistics().scanned - before.scanned, count)
      }
      for (const [mode, run] of Object.entries(methods)) {
        const before = view.statistics()
        const medianMs = measure(run, frames)
        const scanned =
          mode === 'indexed' ? (view.statistics().scanned - before.scanned) / repeats : size
        const affected =
          mode === 'indexed' ? (view.statistics().affected - before.affected) / repeats : groups
        assert.equal(scanned, mode === 'indexed' ? count : size)
        console.log(
          JSON.stringify({
            size,
            groups,
            count,
            spread,
            mode,
            medianMs,
            scanned,
            affected,
            sampledBytesPerRead: await allocations(run, frames),
          }),
        )
      }
      table.dispose()
    }
  }
} finally {
  profiler.disconnect()
}
