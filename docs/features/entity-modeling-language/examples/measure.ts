import assert from 'node:assert/strict'
import { cpus, release, totalmem } from 'node:os'
import { performance } from 'node:perf_hooks'
import { compileGame, ref } from 'everlight-engine/composition'
import { encounter } from './character/encounter.ts'

// Small, repeatable cost sample. Measurements are observations, never pass criteria.
const gc = globalThis.gc
if (!gc) throw new Error('Run with node --expose-gc')
const round = (n: number) => Math.round(n * 1000) / 1000
const bytes = (data: unknown) => Buffer.byteLength(JSON.stringify(data))
const start = performance.now()
const plan = compileGame(encounter)
const coldCompileMs = round(performance.now() - start)
const target = ref('Rowan', 'Health', 'current')
const hit = { amount: 20 }
const warmup = 100
const samples = 500

function sample<T>(
  setup: () => T,
  operation: (input: T) => unknown,
  check: (input: T, output: unknown) => void,
) {
  const times: number[] = []
  for (let i = 0; i < warmup + samples; i++) {
    const input = setup()
    const t = performance.now()
    const value = operation(input)
    const elapsed = performance.now() - t
    check(input, value)
    if (i >= warmup) times.push(elapsed * 1000)
  }
  times.sort((a, b) => a - b)
  const percentile = (q: number) => round(times[Math.ceil(q * times.length) - 1])
  return { p50: percentile(0.5), p95: percentile(0.95) }
}
const one = plan.create()
one.send('hit', hit, 'Rowan')
const saved = one.snapshot()
const microseconds = {
  compile: sample(
    () => encounter,
    (source) => compileGame(source),
    (_, v) => assert.ok(v),
  ),
  create: sample(
    () => plan,
    (source) => source.create(),
    (_, v) => assert.ok(v),
  ),
  hit: sample(
    () => plan.create(),
    (run) => run.send('hit', hit, 'Rowan'),
    (run, events) => {
      assert.equal(run.read(target), 100)
      assert.ok(Array.isArray(events) && events.length === 1 && events[0].value === 100)
      run.dispose()
    },
  ),
  restore: sample(
    () => saved,
    (input) => plan.restore(input),
    (_, v) => assert.ok(v),
  ),
}

const runs = 1024
gc()
const before = process.memoryUsage()
const held = Array.from({ length: runs }, () => plan.create())
gc()
const after = process.memoryUsage()
assert.equal(
  held.reduce((sum, run) => sum + run.read(target), 0),
  runs * 120,
)
for (const run of held) run.dispose()
assert.equal(plan.restore(saved).read(target), 100)
console.log(
  JSON.stringify(
    {
      environment: {
        node: process.version,
        platform: process.platform,
        release: release(),
        arch: process.arch,
        cpu: cpus()[0]?.model,
        logicalCpus: cpus().length,
        memoryBytes: totalmem(),
      },
      model: {
        placements: plan.ir.entities.length,
        columns: plan.graph.columns.length,
        gameBytes: bytes(plan.ir),
        snapshotBytes: bytes(saved),
        input: { target: 'Rowan', event: 'hit', ...hit },
      },
      warmup,
      samples,
      coldCompileMs,
      microseconds,
      retained: {
        runs,
        heapBytes: after.heapUsed - before.heapUsed,
        arrayBufferBytes: after.arrayBuffers - before.arrayBuffers,
        heapBytesPerRun: round((after.heapUsed - before.heapUsed) / runs),
        arrayBufferBytesPerRun: round((after.arrayBuffers - before.arrayBuffers) / runs),
      },
    },
    null,
    2,
  ),
)
