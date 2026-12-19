import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  component,
  cue,
  derive,
  entity,
  event,
  game,
  increment,
  matching,
  multiply,
  payload,
  ref,
  seconds,
  system,
  when,
} from 'everlight-engine/composition'
import { compileTrials, trials, trial } from 'everlight-engine/trials'
import { nodeWorkers } from 'everlight-engine/trials/node'

const sizes = {
  short: { stations: 16, ships: 8, days: 8 },
  long: { stations: 1024, ships: 256, days: 32 },
}
function prepare({ stations, ships, days }) {
  const docks = Array.from({ length: stations }, (_, i) =>
    entity('Port' + i, component('stock', i), derive('pairs', multiply(2, ref('stock')))),
  )
  const route = game(
    docks,
    system('Coast', matching('stock'), when(event('ship'), increment('stock', payload()))),
  )
  const entries = Array.from({ length: days }, (_, day) =>
    trial('D' + day, {
      through: ships,
      seed: day,
      inputs: Array.from({ length: ships }, (_, i) => cue(seconds(i + 1), 'ship', 1 + (day % 8))),
    }),
  )
  const source = trials(route, ref('Port0', 'stock'), ref('Port' + (stations - 1), 'pairs'), entries)
  return compileTrials(source)
}
function check(result, { stations, ships, days }) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  assert.equal(result.value.length, days)
  for (const [day, row] of result.value.entries()) {
    if (!row.result.ok) assert.fail(row.result.error.code)
    const { ticks, cursors, values, complete, events } = row.result.value
    assert.equal(row.id, 'D' + day)
    assert.equal(complete, true)
    assert.equal(events.length, 0)
    assert.equal(ticks.length, ships + 1)
    const counts = values['Port0.stock']
    const pairs = values['Port' + (stations - 1) + '.pairs']
    for (let i = 0; i <= ships; i++) {
      const expected = i * (1 + (day % 8))
      assert.equal(ticks[i], i * 1e6)
      assert.equal(cursors[i], i)
      assert.equal(counts[i], expected)
      assert.equal(pairs[i], 2 * (stations - 1 + expected))
    }
  }
}
function summary(list) {
  const sorted = list.toSorted((a, b) => a - b)
  const mid = sorted.length / 2
  return { samplesMs: list, medianMs: (sorted[mid - 1] + sorted[mid]) / 2 }
}
const pool = nodeWorkers(4)
const run = (plan, mode) => (mode === 'serial' ? plan.run() : plan.dispatch(pool))
if (process.argv[2] === 'memory') {
  // Each high-water mark belongs to a fresh process, including compilation,
  // all worker isolates, and the full report.
  const spec = sizes[process.argv[3]]
  const result = await run(prepare(spec), process.argv[4])
  const { maxRSS } = process.resourceUsage()
  check(result, spec)
  console.log(maxRSS)
} else {
  const data = {}
  for (const [key, spec] of Object.entries(sizes)) {
    const plan = prepare(spec)
    const expected = plan.run()
    check(expected, spec)
    assert.deepEqual(await plan.dispatch(pool), expected)
    const times = { serial: [], parallel: [] }
    for (let n = 0; n < 3; n++)
      for (const mode of ['serial', 'parallel', 'parallel', 'serial']) {
        const start = performance.now()
        const report = await run(plan, mode)
        times[mode].push(performance.now() - start)
        check(report, spec)
        assert.deepEqual(report, expected)
      }
    const peakKiB = (mode) =>
      Number(
        execFileSync(process.execPath, [fileURLToPath(import.meta.url), 'memory', key, mode], {
          encoding: 'utf8',
        }),
      )
    data[key] = {
      ...spec,
      updates: spec.days * spec.ships * spec.stations,
      serial: { ...summary(times.serial), peakKiB: peakKiB('serial') },
      parallel: { ...summary(times.parallel), peakKiB: peakKiB('parallel') },
    }
  }
  console.log(
    JSON.stringify(
      { node: process.version, cpu: cpus()[0].model, width: pool.size, order: 'ABBA x 3', data },
      null,
      2,
    ),
  )
}
