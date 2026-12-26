// node --import tsx tests/operation-order-bench.mjs --rows 1000 --limit 8 --min-hp 89
// Projection compares two complete refreshes. Ranking compares two JS kernels on validated rows.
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
  execute,
  field,
  fields,
  inputs,
  math,
} from '../packages/engine/src/operation/index.js'
import { problem, value } from './support/operation.js'
import { fleetData } from './support/operation-benchmark.js'

const { values } = parseArgs({
  options: {
    rows: { type: 'string', default: '1000' },
    limit: { type: 'string', default: '8' },
    'min-hp': { type: 'string', default: '89' },
    warmup: { type: 'string', default: '20' },
    samples: { type: 'string', default: '60' },
    rounds: { type: 'string', default: '4' },
    worker: { type: 'string' },
  },
})
const [rows, limit, minHp, warmup, samples, rounds] = [
  values.rows,
  values.limit,
  values['min-hp'],
  values.warmup,
  values.samples,
  values.rounds,
].map(Number)
for (const n of [rows, limit, minHp, warmup, samples, rounds])
  assert.ok(Number.isSafeInteger(n) && n >= 0)
assert.ok(samples && rounds)
const seed = 73
const schema = { fleet: z.array(z.object({ id: z.number(), hp: z.number(), lane: z.number() })) }
const { fleet } = inputs(schema)
const link = (expr) => value(compile(expr, { inputs: schema }))
const run = (expr, data) => execute(link(expr), { inputs: { fleet: data } })
const columns = { ship: field('id'), health: field('hp'), route: field('lane') }
const projectFirst = (cols, threshold) =>
  c.filter(c.project(fleet, cols), compare.above(field('health'), threshold))
const filterFirst = (cols, threshold) =>
  c.project(c.filter(fleet, compare.above(field('hp'), threshold)), cols)
const ranked = c.sortBy(fleet, c.desc('hp'))
const sort = (data, k) =>
  data
    .slice()
    .sort((a, b) => b.hp - a.hp)
    .slice(0, k)

// Small k only. Insert after equals so later ties never evict an earlier row.
function top(data, k) {
  const best = []
  if (!k) return best
  for (const row of data) {
    if (best.length === k && row.hp <= best[k - 1].hp) continue
    let i = 0
    while (i < best.length && best[i].hp >= row.hp) i++
    best.splice(i, 0, row)
    if (best.length > k) best.pop()
  }
  return best
}

function controls() {
  const tied = [3, 9, 9, 0, 9].map((hp, i) => ({ id: 5 - i, hp, lane: 0 }))
  for (const data of [[], tied]) {
    for (const k of [0, 1, 2, 8]) {
      const expected = value(run(c.limit(ranked, k), data))
      assert.deepEqual(sort(data, k), expected)
      assert.deepEqual(top(data, k), expected)
    }
  }
  const combined = fields({ leaders: c.limit(ranked, 2), all: ranked })
  assert.deepEqual(value(run(combined, tied)), { leaders: [tied[1], tied[2]], all: sort(tied, 5) })

  // Moving the predicate would hide a division error in an unused column of a rejected row.
  const unsafe = { ...columns, unused: math.divide(1, field('hp')) }
  const ids = (expr) => c.map(expr, field('ship'))
  assert.deepEqual(problem(run(ids(projectFirst(unsafe, 0)), tied)).context.rows, [3])
  assert.deepEqual(value(run(ids(filterFirst(unsafe, 0)), tied)), [5, 4, 3, 1])
  for (const hp of [NaN, Infinity, -Infinity, undefined]) {
    const data = [tied[1], { ...tied[0], hp }]
    for (const expr of [
      c.limit(ranked, 0),
      c.limit(ranked, 1),
      projectFirst(columns, 0),
      filterFirst(columns, 0),
    ]) {
      assert.deepEqual(problem(run(expr, data)).path, ['inputs', 'fleet', 1, 'hp'])
    }
  }
}

const pairs = [
  ['project-filter', 'filter-project'],
  ['sort-limit', 'top-k'],
]
function measure(name) {
  const data = fleetData(rows, seed)
  const binding = { inputs: { fleet: data } }
  const projection = pairs[0].includes(name)
  const expr = projectFirst(columns, minHp)
  const expected = value(run(projection ? expr : c.limit(ranked, limit), data))
  const session = projection
    ? value(link(name === 'project-filter' ? expr : filterFirst(columns, minHp)).open(binding))
    : undefined
  const kernel = name === 'sort-limit' ? sort : top
  const times = []
  for (let i = 0; i < warmup + samples; i++) {
    const start = performance.now()
    const result = session ? session.refresh() : kernel(data, limit)
    const elapsed = performance.now() - start
    assert.deepEqual(session ? value(result) : result, expected)
    if (i >= warmup) times.push(elapsed)
  }
  session?.dispose()
  times.sort((a, b) => a - b)
  const quantile = (p) => Number(times[Math.ceil(p * samples) - 1].toPrecision(4))
  return {
    name,
    outputRows: expected.length,
    medianMs: quantile(0.5),
    p95Ms: quantile(0.95),
    peakRssKiB: process.resourceUsage().maxRSS,
  }
}

if (values.worker) {
  assert.ok(pairs.flat().includes(values.worker))
  console.log(JSON.stringify(measure(values.worker)))
} else {
  controls()
  const results = []
  for (let round = 1; round <= rounds; round++) {
    for (const pair of pairs) {
      for (const name of round % 2 ? pair : pair.toReversed()) {
        const args = [
          ...process.execArgv,
          fileURLToPath(import.meta.url),
          ...process.argv.slice(2),
          '--worker',
          name,
        ]
        results.push({
          round,
          ...JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8' })),
        })
      }
    }
  }
  console.log(
    JSON.stringify(
      {
        node: process.version,
        cpu: cpus()[0].model,
        commit: execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(),
        seed,
        rows,
        limit,
        minHp,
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
