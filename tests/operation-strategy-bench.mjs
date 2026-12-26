// node --import tsx tests/operation-strategy-bench.mjs [--rows 20000] [--case projection]
// Each on/off pair differs in one switch. Repeat in reverse order in fresh processes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpus } from 'node:os'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import {
  collection as c,
  compile,
  field,
  fields,
  inputs,
} from '../packages/engine/src/operation/index.js'
import { diagnostics } from '../packages/engine/src/operation/optimizer.js'
import { value } from './support/operation.js'
import { fleetData } from './support/operation-benchmark.js'

const scenarios = { single: 'fuse', two: 'share', prefix: 'share', projection: 'project' }
const { values } = parseArgs({
  options: {
    rows: { type: 'string', default: '20000' },
    samples: { type: 'string', default: '30' },
    warmup: { type: 'string', default: '10' },
    rounds: { type: 'string', default: '2' },
    case: { type: 'string' },
    worker: { type: 'string' },
  },
})
const rows = Number(values.rows)
const samples = Number(values.samples)
const warmup = Number(values.warmup)
const rounds = Number(values.rounds)
for (const count of [rows, samples, warmup, rounds]) assert.ok(Number.isSafeInteger(count) && count >= 0)
assert.ok(samples && rounds)
const cases = values.case ? [values.case] : Object.keys(scenarios)
for (const name of cases) assert.ok(Object.hasOwn(scenarios, name), 'Unknown case: ' + name)
const seed = 73

function measure(name, enabled) {
  const wide = name === 'projection'
  const keys = wide
    ? ['hp', 'id', 'lane', 'armor', 'fuel', 'mass', 'speed', 'range', 'cost']
    : ['hp', 'id', 'lane']
  const columns = (fn) => Object.fromEntries(keys.map((key) => [key, fn(key)]))
  const schema = { fleet: z.array(z.object(columns(() => z.number()))) }
  const { fleet } = inputs(schema)
  const hp = field('hp')
  const amounts = c.map(fleet, hp)
  const data = fleetData(rows, seed)
  let total = 0,
    max = null
  for (const ship of data) {
    total += ship.hp
    if (max === null || ship.hp > max) max = ship.hp
    if (wide) Object.assign(ship, { armor: 7, fuel: 6, mass: 5, speed: 4, range: 3, cost: 2 })
  }
  const [expression, expected] = {
    single: [c.sum(amounts), total],
    two: [fields({ total: c.sum(amounts), max: c.max(amounts) }), { total, max }],
    prefix: [
      fields({ first: c.first(amounts), total: c.sum(amounts) }),
      { first: data[0]?.hp ?? null, total },
    ],
    projection: [c.sum(c.map(fleet, fields(columns(field))), hp), total],
  }[name]
  const toggle = scenarios[name]
  const plan = value(
    compile(expression, {
      inputs: schema,
      optimize: { fuse: toggle !== 'fuse' || enabled, share: toggle !== 'share' || enabled },
      [diagnostics]: { project: wide && enabled },
    }),
  )
  const { fused, shared } = plan.explain().optimizations
  const views = Object.keys(shared).length
  if (toggle === 'share') assert.equal(views, enabled ? 1 : 0)
  if (toggle === 'fuse') assert.equal(fused, enabled ? 1 : 0)
  if (toggle === 'project') assert.equal(fused, enabled ? 0 : 1)

  // Time full refresh, including schema checks. Exclude the reference and comparisons.
  const session = value(plan.open({ inputs: { fleet: data } }))
  assert.deepEqual(session.read(), expected)
  const times = []
  for (let i = 0; i < warmup + samples; i++) {
    const start = performance.now()
    const result = session.refresh()
    const elapsed = performance.now() - start
    assert.deepEqual(value(result), expected)
    if (i >= warmup) times.push(elapsed)
  }
  session.dispose()
  times.sort((a, b) => a - b)
  const quantile = (p) => Number(times[Math.ceil(p * samples) - 1].toPrecision(4))
  return {
    name,
    toggle,
    enabled,
    fused,
    views,
    medianMs: quantile(0.5),
    p95Ms: quantile(0.95),
    peakRssKiB: process.resourceUsage().maxRSS,
  }
}

if (values.worker) {
  assert.ok(values.case && ['on', 'off'].includes(values.worker))
  console.log(JSON.stringify(measure(values.case, values.worker === 'on')))
} else {
  const results = []
  for (let round = 1; round <= rounds; round++) {
    for (const name of cases) {
      for (const flag of round % 2 ? ['off', 'on'] : ['on', 'off']) {
        const output = execFileSync(
          process.execPath,
          [
            ...process.execArgv,
            fileURLToPath(import.meta.url),
            '--case',
            name,
            '--worker',
            flag,
            '--samples',
            String(samples),
            '--rows',
            String(rows),
            '--warmup',
            String(warmup),
          ],
          { encoding: 'utf8' },
        )
        results.push({ round, ...JSON.parse(output) })
      }
    }
  }
  console.log(
    JSON.stringify(
      {
        environment: { node: process.version, cpu: cpus()[0].model },
        rows,
        seed,
        warmup,
        samples,
        rounds,
        results,
      },
      null,
      2,
    ),
  )
}
