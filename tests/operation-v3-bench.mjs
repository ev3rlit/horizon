// node --import tsx tests/operation-v3-bench.mjs [--rows 4000] [--case difference]
// Each process measures one expanded or specialized plan, including validation and index construction.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpus } from 'node:os'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import {
  collection as c,
  compare,
  compile,
  field,
  inputs,
} from '../packages/engine/src/operation/index.js'
import { diagnostics } from '../packages/engine/src/operation/optimizer.js'
import { value } from './support/operation.js'
import { fleetData } from './support/operation-benchmark.js'

const names = ['every', 'partition', 'intersection', 'difference', 'zip', 'chunk']
const { values } = parseArgs({
  options: {
    rows: { type: 'string', default: '1000' },
    samples: { type: 'string', default: '60' },
    warmup: { type: 'string', default: '20' },
    rounds: { type: 'string', default: '4' },
    case: { type: 'string' },
    unique: { type: 'boolean', default: false },
    worker: { type: 'string' },
  },
})
const seed = 73
const rows = Number(values.rows)
const samples = Number(values.samples)
const warmup = Number(values.warmup)
const rounds = Number(values.rounds)
for (const count of [rows, samples, warmup, rounds]) assert.ok(Number.isSafeInteger(count) && count >= 0)
assert.ok(samples && rounds)
const cases = values.case === undefined ? names : [values.case]
for (const name of cases) assert.ok(names.includes(name), 'Unknown case: ' + name)

function scenario(name) {
  const data = fleetData(rows, seed)
  if (name === 'every' || name === 'partition') {
    const schema = { fleet: z.array(z.object({ id: z.number(), lane: z.number(), hp: z.number() })) }
    const { fleet } = inputs(schema)
    const hp = field('hp')
    if (name === 'every') {
      if (data.length) data[0].hp = 0
      const expr = c.every(c.map(fleet, hp), (x) => compare.above(x, 0))
      return { schema, expr, bindings: { fleet: data }, expected: data.every((ship) => ship.hp > 0) }
    }
    const expr = c.partition(fleet, compare.above(hp, 49))
    const expected = { passed: data.filter((s) => s.hp > 49), failed: data.filter((s) => s.hp <= 49) }
    return { schema, expr, bindings: { fleet: data }, expected }
  }

  const left = data.map((ship) => (values.unique ? ship.id : ship.hp))
  const numbers = z.array(z.number())
  if (name === 'chunk') {
    const schema = { left: numbers }
    const expr = c.chunk(inputs(schema).left, 16)
    const expected = []
    for (let i = 0; i < rows; i += 16) expected.push(left.slice(i, i + 16))
    return { schema, expr, bindings: { left }, expected }
  }
  const schema = { left: numbers, right: numbers }
  const source = inputs(schema)
  const expr = c[name](source.left, source.right)
  // Bound the nested membership scan while retaining duplicates, hits and misses.
  const right = name === 'zip' ? left.slice(1) : left.slice(0, 64)
  const expected =
    name === 'zip'
      ? right.map((x, i) => [left[i], x])
      : name === 'intersection'
        ? [...new Set(left)].filter((x) => right.includes(x))
        : left.filter((x) => !right.includes(x))
  return { schema, expr, bindings: { left, right }, expected }
}

function measure(name, enabled) {
  const { schema, expr, bindings, expected } = scenario(name)
  let reason
  const plan = value(
    compile(expr, {
      inputs: schema,
      [diagnostics]: {
        sequences: enabled,
        report(decision) {
          if (decision.rule === 'sequence') reason = decision.reason
        },
      },
    }),
  )
  assert.equal(reason, name)
  const session = value(plan.open({ inputs: bindings }))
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
    enabled,
    reason,
    rightRows: bindings.right?.length,
    passedRows: expected.passed?.length,
    outputRows: expected.length,
    medianMs: quantile(0.5),
    p95Ms: quantile(0.95),
    peakRssKiB: process.resourceUsage().maxRSS,
  }
}

if (values.worker) {
  assert.ok(values.case && ['on', 'off'].includes(values.worker))
  console.log(JSON.stringify(measure(values.case, values.worker === 'on')))
} else {
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const dirty = Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }))
  const results = []
  const args = [
    ...process.execArgv,
    fileURLToPath(import.meta.url),
    '--rows',
    values.rows,
    '--samples',
    values.samples,
    '--warmup',
    values.warmup,
    ...(values.unique ? ['--unique'] : []),
  ]
  for (let round = 1; round <= rounds; round++) {
    for (const name of cases) {
      for (const flag of round % 2 ? ['off', 'on'] : ['on', 'off']) {
        const output = execFileSync(process.execPath, [...args, '--case', name, '--worker', flag], {
          encoding: 'utf8',
        })
        results.push({ round, ...JSON.parse(output) })
      }
    }
  }
  const environment = { node: process.version, cpu: cpus()[0].model, commit, dirty }
  console.log(
    JSON.stringify(
      { environment, rows, seed, unique: values.unique, warmup, samples, rounds, results },
      null,
      2,
    ),
  )
}
