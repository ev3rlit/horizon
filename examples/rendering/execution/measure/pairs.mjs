// Each member has a new JS heap. Alternate run order to limit warm-machine bias.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { join, resolve } from 'node:path'

const [root, command = 'cpu', prefix = command] = process.argv.slice(2)
const args = { cpu: ['160'], budget: ['1600'], deadline: ['1600'], mock: ['base', '6'] }
assert.ok(
  root && (command === 'read' || Object.hasOwn(args, command)),
  'pairs.mjs <directory> cpu|budget|deadline|mock|read [label]',
)
const directory = command === 'read' ? resolve(root) : resolve(root, command)
if (command !== 'read') mkdirSync(directory)
const rows = []
const load = []
const retained = {}
let reference
for (let i = 1; i <= 8; i++) {
  const pair = {}
  for (const phase of i % 2 ? ['before', 'after'] : ['after', 'before']) {
    const output = join(directory, prefix + '-' + i + '-' + phase + '.json')
    if (command !== 'read') {
      load.push({ i, phase, before: loadavg() })
      execFileSync(
        process.execPath,
        [
          '--expose-gc',
          '--import',
          'tsx',
          'examples/rendering/execution/measure/run.ts',
          command,
          output,
          ...args[command],
        ],
        {
          cwd: resolve(root, phase),
          env: { ...process.env, TSX_TSCONFIG_PATH: 'examples/rendering/tsconfig.json' },
          stdio: ['ignore', 'ignore', 'inherit'],
        },
      )
      load.at(-1).after = loadavg()
    }
    const { summary, samples, memory, startup, cold, runs, ...identity } = JSON.parse(
      readFileSync(output),
    )
    if (identity.retention) {
      // A retention experiment can change intermediate history sizes, never the
      // accepted input, the completed checkpoint or the pre-checked turn stream.
      const { history, one } = identity.retention
      assert.deepEqual(history.at(-1), one)
      retained[phase] ??= history
      assert.deepEqual(history, retained[phase])
      identity.retention = { one, requests: history.map((h) => h.request) }
    }
    if (runs)
      identity.trace = runs.map(({ commands, sequence }) => ({
        commands,
        sequence: sequence.map(({ submitMs, idleMs, simulationMs, ...frame }) => frame),
      }))
    reference ??= identity
    assert.deepEqual(identity, reference)
    pair[phase] = summary
  }
  rows.push(pair)
  if (command !== 'read') console.error('Completed pair', i)
}

function median(values) {
  const sorted = values.toSorted((a, b) => a - b)
  return (sorted[3] + sorted[4]) / 2
}
const result = {}
if (retained.before) {
  const peak = (phase) =>
    Object.fromEntries(
      ['total', 'bytes', 'stateBytes'].map((key) => [
        key,
        Math.max(...retained[phase].map((h) => h[key])),
      ]),
    )
  result.peak = { before: peak('before'), after: peak('after') }
}
for (const key of Object.keys(rows[0].before)) {
  const aggregate = (phase) =>
    Object.fromEntries(
      ['n', 'p50', 'p95', 'p99'].map((q) => [q, median(rows.map((r) => r[phase][key][q]))]),
    )
  const changes = rows.map(({ before, after }) => 100 * (1 - after[key].p50 / before[key].p50))
  const improvement = median(changes)
  const wins = changes.filter((v) => v > 0).length
  const slower = rows.filter(({ before, after }) => after[key].p95 > before[key].p95 * 1.1).length
  result[key] = {
    before: aggregate('before'),
    after: aggregate('after'),
    improvement,
    wins,
    slower,
    speedThreshold: improvement >= 5 && wins >= 7 && slower < 2,
  }
}
if (result.peak && result.budget1) {
  const { before, after } = result.peak
  result.peak.memoryThreshold =
    2 * after.total <= before.total &&
    2 * after.bytes <= before.bytes &&
    result.budget1.improvement >= -5 &&
    result.budget1.slower < 2
}
if (command !== 'read')
  writeFileSync(join(directory, 'comparison.json'), JSON.stringify(result, null, 2) + '\n')
if (command !== 'read') writeFileSync(join(directory, 'load.json'), JSON.stringify(load) + '\n')
console.log(JSON.stringify(result))
