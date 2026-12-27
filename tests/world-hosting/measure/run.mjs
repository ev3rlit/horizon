// From the repo root: H6_PYTHON=... node tests/world-hosting/measure/run.mjs <output> [h3 h4 h5 h6]
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { cpus, loadavg, release, totalmem } from 'node:os'
import plan from './plan.json' with { type: 'json' }
import { eligible, readRows, summarize } from './report.mjs'

const root = 'tests/world-hosting/'
const command = (binary, args, cwd) =>
  execFileSync(binary, args, { cwd, encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024 })
const source = (args, cwd) => command(process.execPath, ['--import', 'tsx', ...args], cwd)

export function sample(group, index, cwd) {
  const { cases, warmups, rounds } = plan.groups[group]
  const args =
    group === 'h5'
      ? [root + 'worker-bench.ts', ...cases[index], rounds, warmups]
      : [root + 'measure/' + group + (group === 'h6' ? '.mjs' : '.ts'), index]
  const data = JSON.parse(source(args.map(String), cwd))
  return { load1m: loadavg()[0], data }
}

function recovery(out) {
  const file = join(out, 'recovery.jsonl')
  const recorded = existsSync(file) ? readRows(out, 'recovery') : []
  for (let i = recorded.length; i < plan.repeats; i++) {
    const log = source([
      '--test',
      '--test-reporter=spec',
      'tests/world-hosting-worker-integration.test.ts',
    ])
    const duration = Number(log.match(/SQLite worker recovery ms ([0-9.]+)/)?.[1])
    assert.ok(duration > 0 && log.includes('pass 1'))
    appendFileSync(file, JSON.stringify({ repeat: i + 1, duration }) + '\n')
    console.log('recovery', i + 1, duration)
  }
}

function run(out, group) {
  const file = join(out, group + '.jsonl')
  const completed = existsSync(file) ? readRows(out, group) : []
  const summaries = []
  for (const index of plan.groups[group].cases.keys()) {
    if (!eligible(group, index, summaries)) continue
    const rows = []
    for (let repeat = 1; repeat <= plan.repeats; repeat++) {
      let row = completed.shift()
      if (row) assert.deepEqual([row.index, row.repeat], [index, repeat])
      else {
        row = { index, repeat, ...sample(group, index) }
        appendFileSync(file, JSON.stringify(row) + '\n')
      }
      rows.push(row.data)
    }
    const summary = (summaries[index] = summarize(group, index, rows))
    console.log(group, index, summary.args, summary.pass ? 'pass' : summary.missed)
  }
  assert.equal(completed.length, 0)
  if (group === 'h5') recovery(out)
}

if (import.meta.main) {
  const [out, ...names] = process.argv.slice(2)
  assert.ok(out, 'provide a results directory')
  const chosen = names.length ? names : Object.keys(plan.groups)
  assert.ok(chosen.every((g) => Object.hasOwn(plan.groups, g)))
  mkdirSync(out, { recursive: true })
  const file = join(out, 'environment.json')
  const env = {
    plan,
    node: process.version,
    sqlite: process.versions.sqlite,
    os: release(),
    cpu: cpus()[0].model,
    arch: process.arch,
    memory: totalmem(),
    cores: cpus().length,
    tsx: JSON.parse(readFileSync('node_modules/tsx/package.json', 'utf8')).version,
    git: command('git', ['rev-parse', 'HEAD']).trim(),
  }
  if (chosen.includes('h6')) {
    env.python = command(process.env.H6_PYTHON || 'python3', [
      '-c',
      'import sys,grpc,google.protobuf;print(sys.version.split()[0],grpc.__version__,google.protobuf.__version__)',
    ]).trim()
  }
  if (existsSync(file)) assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), env)
  else writeFileSync(file, JSON.stringify(env, null, 2) + '\n', { flag: 'wx' })
  for (const name of chosen) run(out, name)
}
