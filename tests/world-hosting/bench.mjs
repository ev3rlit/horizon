// Build first with tsc -p tsconfig.core.json. The source fixture only declares
// the shop. The timed path uses a single compiled engine and no source hooks.
import assert from 'node:assert/strict'
import { arch, cpus, release } from 'node:os'
import { performance, PerformanceObserver } from 'node:perf_hooks'
import { setImmediate } from 'node:timers/promises'
import { seed, hz } from './fixture.mjs'
import { cases as allCases, inputs, reference, verify, start, steps, poll } from './trace.mjs'
import { checkBoundaries } from './boundaries.mjs'

const mode = process.argv[2] ?? '--measure'
assert.ok(['--check', '--short', '--measure', '--only', '--observe-gc'].includes(mode))
const cases = mode === '--only' ? allCases.filter((spec) => spec.id === process.argv[3]) : allCases
assert.ok(cases.length, 'Specify one case: ' + allCases.map((spec) => spec.id).join(', '))
const [warmup, repeats] = mode === '--check' ? [0, 0] : mode === '--short' ? [3, 7] : [6, 31]
const info = {
  node: process.version,
  v8: process.versions.v8,
  os: process.platform,
  release: release(),
  arch: arch(),
  cpu: cpus()[0]?.model ?? null,
  seed,
  hz,
  steps,
  inputs,
  warmup,
  repeats,
  ...(mode === '--only' && { isolated: cases[0].id }),
}
const control = reference()
const results = {}
for (const spec of cases) results[spec.id] = { ...spec, ...verify(spec, control), samples: [] }
const checks = checkBoundaries()

// Diagnostic runs only. This observer never forces GC or subtracts pauses
// from the samples. It can change timing, so report its runs separately.
const entries = []
const ranges = []
const observer =
  mode === '--observe-gc'
    ? new PerformanceObserver((list) => entries.push(...list.getEntries()))
    : undefined
observer?.observe({ entryTypes: ['gc'] })

// One wall-clock sample covers a complete fixed replay. The nested timer
// measures groups of polls, never an individual one. JSON, client rendering,
// registration, snapshots and assertions are excluded. Only 'local' applies
// packets to the client replica during the timed section.
function trial(spec, round) {
  const run = start(spec)
  try {
    let readMs = 0,
      fields = 0
    const started = performance.now()
    for (let step = 0; step < steps; step++) {
      run.post(step)
      if (spec.polls) {
        const begin = performance.now()
        for (let p = 0; p < spec.polls; p++) {
          for (const seat of run.seats) fields += poll(seat, spec).packet.fields.length
        }
        readMs += performance.now() - begin
      }
      run.advance()
    }
    const end = performance.now()
    const elapsed = end - started
    if (observer && round >= 0) ranges.push({ id: spec.id, round, started, end })
    assert.deepEqual(run.snapshot(), control.checkpoints[steps])
    assert.deepEqual(run.outputs, control.outputs)
    const rows = spec.polls ? (spec.full ? steps * spec.polls : 1 + inputs.length) : 0
    let expected = 0
    for (const seat of run.seats) {
      expected += (seat.peer === 'Bo' ? 1 : 3) * rows
      const after = spec.local ? seat.view.after : seat.after
      assert.equal(after?.cursor ?? 0, steps * spec.polls)
    }
    assert.equal(fields, expected)
    return [Math.round(elapsed * 1e6), Math.round(readMs * 1e6)]
  } finally {
    run.close()
  }
}

function stats(values) {
  const sorted = values.toSorted((a, b) => a - b)
  const percentile = (p) => sorted[Math.ceil(p * values.length) - 1]
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const variance = values.reduce((a, v) => a + (v - mean) ** 2, 0) / (values.length - 1)
  return { median: percentile(0.5), p95: percentile(0.95), mean, variance }
}

for (let round = -warmup; round < repeats; round++) {
  // Rotate and reverse to avoid a fixed position relative to the largest fan-out.
  const offset = (round + warmup) % cases.length
  const ordered = [...cases.slice(offset), ...cases.slice(0, offset)]
  if (round % 2) ordered.reverse()
  for (const spec of ordered) {
    try {
      const sample = trial(spec, round)
      if (round >= 0) results[spec.id].samples.push(sample)
    } catch (error) {
      error.message = spec.id + ' round ' + round + ' ' + error.message
      throw error
    }
  }
}

if (observer) {
  await setImmediate()
  await setImmediate()
  entries.push(...observer.takeRecords())
  observer.disconnect()
  assert.ok(entries.length, 'No GC events observed')
  for (const { id, round, started, end } of ranges) {
    let overlap = 0
    for (const { startTime, duration } of entries)
      overlap += Math.max(0, Math.min(end, startTime + duration) - Math.max(started, startTime))
    const row = results[id]
    row.gcOverlapNs ??= []
    row.gcOverlapNs[round] = Math.round(overlap * 1e6)
  }
}

if (repeats)
  for (const row of Object.values(results)) {
    row.totalNs = stats(row.samples.map((pair) => pair[0]))
    if (row.packets) row.perPollNs = stats(row.samples.map((pair) => pair[1] / row.packets))
  }
console.log(
  JSON.stringify({
    info,
    checks,
    purchases: control.purchases,
    outputs: control.outputs,
    failures: 0,
    units: ['replayNs', 'pollGroupSumNs'],
    results,
  }),
)
