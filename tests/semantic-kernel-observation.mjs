// Each level owns a fresh V8 heap. Measure simulation and report reads separately.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { arch, cpus, platform, release, totalmem } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  above,
  compileGame,
  component,
  derive,
  emit,
  entity,
  event,
  game,
  guard,
  increment,
  multiply,
  ref,
  telemetryReportSchema,
  when,
} from 'everlight-engine/composition'

const settings = {
  off: { level: 'off' },
  summary: { level: 'summary' },
  sampled: { level: 'detail', sampleEvery: 64, capacity: 8192 },
  detail: { level: 'detail', capacity: 8192 },
}
const rows = 128
const steps = 256
const warmups = 3
const iterations = 13
function stats(samples) {
  const ordered = samples.toSorted((a, b) => a - b)
  return {
    median: ordered[Math.floor(samples.length / 2)],
    p95: ordered[Math.ceil(samples.length * 0.95) - 1],
    samples,
  }
}
function measure(telemetry) {
  const source = game(
    Array.from({ length: rows }, (_, i) =>
      entity(
        'Mill' + i,
        component('turns', 0),
        derive('grain', multiply(ref('turns'), 2)),
        when(
          event('crank'),
          guard(above(ref('grain'), -1), increment('turns', 1), emit('milled', ref('grain'))),
        ),
      ),
    ),
  )
  const plan = compileGame(source, { telemetry })
  const runs = [],
    reads = [],
    heaps = []
  let checksum
  let sample
  for (let i = -warmups; i < iterations; i++) {
    let milled = 0,
      count = 0
    const sim = plan.create({
      seed: 42,
      onEmit(e) {
        milled += e.value
        count++
      },
    })
    global.gc()
    const before = process.memoryUsage().heapUsed
    const start = performance.now()
    for (let j = 0; j < steps; j++) sim.send('crank')
    const elapsed = performance.now() - start
    global.gc()
    const heap = process.memoryUsage().heapUsed - before
    const then = performance.now()
    const report = sim.telemetry()
    const readMs = performance.now() - then
    if (i >= 0) {
      runs.push(+elapsed.toFixed(5))
      reads.push(+readMs.toFixed(5))
      heaps.push(heap)
    }
    assert.equal(count, rows * steps)
    assert.equal(milled, rows * steps * (steps - 1))
    assert.equal(sim.read(ref('Mill127', 'grain')), steps * 2)
    assert.equal(report.metrics.omitted + report.entries.length, report.metrics.attempted)
    const result = createHash('sha256')
      .update(JSON.stringify({ state: sim.snapshot(), count, milled }))
      .digest('hex')
    checksum ??= result
    assert.equal(result, checksum)
    if (!sample) {
      telemetryReportSchema.parse(report)
      sample = {
        retained: report.entries.length,
        metrics: report.metrics,
        reportBytes: Buffer.byteLength(JSON.stringify(report)),
      }
    }
    sim.dispose()
  }
  return {
    telemetry,
    checksum,
    ...sample,
    runMs: stats(runs),
    readMs: stats(reads),
    heapDeltaBytes: stats(heaps),
    peakProcessKiB: process.resourceUsage().maxRSS,
  }
}
const which = process.argv[2]
if (which) {
  assert.ok(Object.hasOwn(settings, which))
  console.log(JSON.stringify(measure(settings[which])))
} else {
  const measurements = Object.entries(settings).map(([name]) => {
    console.error('Measuring', name)
    return {
      name,
      ...JSON.parse(
        execFileSync(process.execPath, ['--expose-gc', fileURLToPath(import.meta.url), name], {
          encoding: 'utf8',
        }),
      ),
    }
  })
  assert.equal(new Set(measurements.map((x) => x.checksum)).size, 1)
  assert.equal(new Set(measurements.slice(1).map((x) => x.metrics.attempted)).size, 1)
  console.log(
    JSON.stringify(
      {
        meta: {
          node: process.version,
          os: [platform(), release(), arch()],
          cpu: cpus()[0].model,
          cores: cpus().length,
          memoryBytes: totalmem(),
          workers: 0,
          rows,
          steps,
          warmups,
          iterations,
          seed: 42,
          heap: 'After forced GC minus pre-run heap, before reading report. May be negative due to GC.',
        },
        measurements,
      },
      null,
      2,
    ),
  )
}
