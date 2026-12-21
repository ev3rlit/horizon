// Measure end-to-end wall time, including partition selection, startup,
// cloning, schedule validation and the ordered join. No CPU time summation.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { arch, cpus, platform, release, totalmem } from 'node:os'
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
import { nodeTrialPool } from 'everlight-engine/trials/node'

const sizes = [100, 1000, 10000, 100000]
const events = [8, 512, 16, 4]
const single = process.argv.includes('--single')
const runs = single ? 1 : 4
const workers = 2
const warmups = 1
const repeats = 5
function stats(samples) {
  const ordered = samples.toSorted((a, b) => a - b)
  return {
    median: ordered[Math.floor(samples.length / 2)],
    p95: ordered[Math.ceil(samples.length * 0.95) - 1],
    samples,
  }
}
function workload(size, steps) {
  const rows = Array.from({ length: size }, (_, i) =>
    entity('Station' + i, component('wind', 0), derive('gust', multiply(2, ref('wind')))),
  )
  const model = game(
    rows,
    system('Weather', matching('wind'), when(event('wind'), increment('wind', payload()))),
  )
  const records = Array.from({ length: runs }, (_, i) =>
    trial('Day' + i, {
      through: steps,
      seed: i,
      inputs: Array.from({ length: steps }, (_, t) => cue(seconds(t + 1), 'wind', i + 1)),
    }),
  )
  return compileTrials(
    trials(model, ref('Station0', 'wind'), ref('Station' + (size - 1), 'gust'), records),
  )
}
async function measure(size, steps) {
  const plan = workload(size, steps)
  const reference = plan.run()
  if (!reference.ok) assert.fail(reference.error.code)
  for (const [i, row] of reference.value.entries()) {
    assert.ok(row.result.ok)
    assert.equal(row.result.value.complete, true)
    assert.equal(row.result.value.values['Station' + (size - 1) + '.gust'].at(-1), 2 * (i + 1) * steps)
  }
  async function time(pool, mode) {
    global.gc()
    const start = performance.now()
    const result = await plan.schedule({ pool, mode })
    const ms = +(performance.now() - start).toFixed(5)
    if (!result.ok) assert.fail(JSON.stringify(result.error))
    assert.deepEqual(result.value.report, reference.value)
    return { ms, plan: result.value.schedule }
  }
  const fresh = nodeTrialPool(workers)
  let automatic
  try {
    automatic = await time(fresh, 'auto')
  } finally {
    await fresh.close()
  }
  const pool = nodeTrialPool(workers)
  try {
    const cold = await time(pool, 'parallel')
    const samples = { serial: [], auto: [], parallel: [] }
    const selected = {}
    for (let i = -warmups; i < repeats; i++) {
      const modes = Object.keys(samples)
      if (i % 2) modes.reverse()
      for (const mode of modes) {
        const result = await time(pool, mode)
        if (i >= 0) samples[mode].push(result.ms)
        selected[mode] = result.plan
      }
    }
    const times = Object.fromEntries(Object.entries(samples).map(([name, ms]) => [name, stats(ms)]))
    const threads = pool.inspect()
    assert.equal(new Set(threads.map((t) => t.threadId)).size, workers)
    return {
      size,
      steps,
      runs,
      automatic,
      cold,
      selected,
      times,
      threads,
      efficiency: +(times.serial.median / (workers * times.parallel.median)).toFixed(5),
      peakProcessKiB: process.resourceUsage().maxRSS,
    }
  } finally {
    await pool.close()
    assert.equal(pool.inspect().length, 0)
  }
}

if (process.argv[2] && process.argv[2] !== '--single') {
  const size = Number(process.argv[2])
  assert.ok(sizes.includes(size))
  const steps = Number(process.argv[3] ?? events[sizes.indexOf(size)])
  assert.ok(Number.isSafeInteger(steps) && steps >= 1 && steps <= 4096)
  console.log(JSON.stringify(await measure(size, steps)))
} else {
  const scenarios = sizes.map((size, i) => [size, events[i]])
  // Keep the calibration case at 512 inputs and add an independent, longer
  // run to verify that a fresh pool can pay for startup and compilation.
  scenarios.push([1000, 1536])
  if (single) scenarios.push([1000, 4096])
  const results = scenarios.map(([size, steps]) => {
    console.error('Measuring', size, steps)
    const raw = execFileSync(
      process.execPath,
      [
        '--expose-gc',
        '--max-old-space-size=8192',
        fileURLToPath(import.meta.url),
        String(size),
        String(steps),
        ...(single ? ['--single'] : []),
      ],
      { encoding: 'utf8' },
    )
    const result = JSON.parse(raw)
    console.error(
      size,
      result.automatic.plan.selected,
      result.automatic.ms,
      result.cold.ms,
      result.selected.auto.selected,
      result.times.serial.median,
      result.times.auto.median,
      result.times.parallel.median,
      result.efficiency,
    )
    return result
  })
  console.log(
    JSON.stringify(
      {
        meta: {
          node: process.version,
          os: [platform(), release(), arch()],
          cpu: cpus()[0].model,
          cores: cpus().length,
          memoryBytes: totalmem(),
          workers,
          warmups,
          repeats,
          maxOldSpaceMiB: 8192,
          trace: false,
          seed: 'trial index',
          partition: single ? 'entity ranges' : 'recordings',
          units: 'ms per complete schedule',
          cold: 'one observation per fresh pool',
          workload:
            'Same input and game for all modes per size. Deliberately different event counts across sizes.',
        },
        results,
      },
      null,
      2,
    ),
  )
}
