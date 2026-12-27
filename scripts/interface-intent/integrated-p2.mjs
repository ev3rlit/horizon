// Recheck the two actual P2 channels sharing one changed CLI. The other five
// inputs retain their original samples, even if a comparison falls short.
import assert from 'node:assert/strict'
import { execFileSync, fork, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hrtime } from 'node:process'
import { coreHash, environment, git, options } from './prepare.mjs'
import { coreHash as treeHash } from '../interface-bound/prepare.mjs'
import { base, hash, json } from './protocol.mjs'
import * as source from './p2-protocol.mjs'
import * as bound from '../interface-bound/p2-protocol.mjs'
import { root, directory, order, file, transports, compareTransports } from './integrated-protocol.mjs'
import { verify as original, worker } from './integrated-measure.mjs'

const digest = (path) => hash(readFileSync(path))
const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
const dir = (number) => join(root, 'p2-' + number)
const schedule = order.filter((item) => transports.includes(item.input))
const prior = json(join(directory, 'context.json')).original
const checks = [
  'npm run package:core',
  'npm --prefix packages/cli run build',
  'npm run check',
  'npm run check:public-api',
  'npm --prefix packages/cli run check',
  'node tests/interface-player-startup.mjs',
  'node packages/cli/tests/consumer.mjs --models-only',
  'npm run test:interface',
  'node --import tsx --test --test-concurrency=3 tests/interface-channels.mjs tests/interface-mcp.test.mjs tests/multi-world-interfaces.mjs tests/interface-p2-sample.mjs',
  'node scripts/interface-intent/verify-player.mjs --integrated',
  'node --import tsx scripts/interface-intent/repeat.mjs --verify',
  'node --import tsx scripts/interface-bound/p2-sample.ts',
  'node --import tsx --test --test-concurrency=3 packages/cli/tests/*.test.ts',
  'node --import tsx --test --test-concurrency=4 tests/*.test.ts tests/*.test.tsx tests/*.test.mjs tests/gameplay/*.test.ts',
]

function fingerprint() {
  const inputs = readFileSync(join(base, 'integrated-03/inputs.sha256'), 'utf8')
  assert.equal(hash(inputs), prior.manifest)
  const files = {}
  for (const line of inputs.trimEnd().split('\n')) {
    const [expected, path] = line.split('  ')
    if (path.startsWith('artifacts/cli/dist/')) continue
    files[path] = digest(path)
    if (
      ![
        'scripts/runtime-mcp.mjs',
        'packages/cli/build.mjs',
        'packages/cli/src/main.ts',
        'packages/cli/src/interface.ts',
      ].includes(path)
    )
      assert.equal(files[path], expected, path)
  }
  for (const name of json('artifacts/cli/build.json').files.sort()) {
    const path = join('artifacts/cli/dist', name)
    files[path] = digest(path)
  }
  for (const path of [
    ...Object.keys(prior.files),
    'scripts/interface-intent/integrated-p2.mjs',
    'tests/interface-player-startup.mjs',
  ])
    files[path] = digest(path)
  for (const [path, expected] of Object.entries(prior.files))
    if (!/integrated-(measure|protocol)\.mjs$/.test(path)) assert.equal(files[path], expected, path)
  const current = {
    head: git('rev-parse', 'HEAD'),
    environment: environment(),
    npm: execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim(),
    core: coreHash('dist/core'),
    engine: treeHash('packages/engine/src', '.ts'),
    editor: treeHash('packages/editor/src', '.ts'),
    cliSource: treeHash('packages/cli/src', '.ts'),
    files,
  }
  for (const key of ['environment', 'npm', 'core', 'engine', 'editor'])
    assert.deepEqual(current[key], prior[key])
  return current
}

// Save the test status before running any timed process. A failed gate consumes
// the proposal and produces no time samples.
function quality(folder) {
  const results = []
  const scratch = join('artifacts/interface-intent', 'integrated-' + folder.split('/').at(-1))
  mkdirSync(scratch, { recursive: true })
  for (const command of checks) {
    const start = hrtime.bigint()
    const child = spawnSync('/bin/sh', ['-c', command], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    })
    const elapsedNs = Number(hrtime.bigint() - start)
    const log = (child.stdout ?? '') + (child.stderr ?? '')
    const code = child.status ?? 1
    writeFileSync(join(scratch, results.length + '.log'), log)
    const tests = log.match(/(?:ℹ|#) tests (\d+)/)?.[1]
    results.push({
      command,
      code,
      elapsedNs,
      ...(tests && { tests: Number(tests) }),
      ...(code === 0 &&
        command === 'node tests/interface-player-startup.mjs' && { modules: JSON.parse(child.stdout) }),
    })
    console.log(new Date().toISOString(), command, code, tests ?? '')
    if (code !== 0) break
  }
  save(join(folder, 'quality.json'), results)
  return results.length === checks.length && results.every((row) => row.code === 0)
}

function summarize(number, initial) {
  const folder = dir(number)
  const hashes = {}
  const read = (path) => {
    const raw = readFileSync(join(folder, path), 'utf8')
    hashes[path] = hash(raw)
    return raw
  }
  const context = JSON.parse(read('context.json'))
  assert.equal(context.base, digest(join(root, 'summary.json')))
  assert.equal(context.number, number)
  assert.deepEqual(context.schedule, schedule)
  assert.deepEqual(context.original.environment, prior.environment)
  assert.equal(context.original.core, prior.core)
  assert.equal(context.original.engine, prior.engine)
  assert.equal(context.original.editor, prior.editor)
  const passed = JSON.parse(read('quality.json'))
  assert.deepEqual(
    passed.map((row) => row.command),
    checks,
  )
  assert.ok(passed.every((row) => row.code === 0 && row.elapsedNs > 0))
  const pids = new Set([context.parent])
  const metrics = {}
  for (const [name, driver] of [
    ['p2-source', source],
    ['p2-bound', bound],
  ]) {
    const runs = schedule
      .filter((item) => item.input === name)
      .map((item) => {
        const [header, ...rows] = read(file(item))
          .trimEnd()
          .split('\n')
          .map((line) => JSON.parse(line))
        assert.equal(header.input, item.input)
        assert.equal(header.run, item.run)
        assert.ok(!pids.has(header.pid))
        pids.add(header.pid)
        return { ...header, rows }
      })
    metrics[name] = { ...driver.summarize(runs), upperNs: initial.checks[name].upperNs }
  }
  assert.deepEqual(
    readdirSync(folder)
      .filter((name) => name !== 'summary.json')
      .sort(),
    Object.keys(hashes).sort(),
  )
  return { number, quality: 'pass', metrics, hashes }
}

async function replay() {
  const initial = await original()
  const attempts = []
  for (const entry of readdirSync(root)
    .filter((name) => name.startsWith('p2-'))
    .sort()) {
    const number = attempts.length + 1
    assert.equal(entry, 'p2-' + number)
    const saved = json(join(dir(number), 'summary.json'))
    if (saved.quality === 'pass') {
      const result = summarize(number, initial)
      assert.deepEqual(result, saved)
    } else {
      assert.equal(saved.number, number)
      assert.ok(['fail', 'unsafe'].includes(saved.quality))
    }
    attempts.push(saved)
  }
  return { initial, attempts, decision: compareTransports(initial, attempts) }
}

async function record(cause) {
  const { initial, attempts, decision } = await replay()
  assert.equal(decision.reason, 'continue', 'Experiment closed')
  assert.ok(cause?.trim())
  const number = decision.used + 1
  const folder = dir(number)
  const started = new Date().toISOString()
  mkdirSync(folder)
  let position = -1
  let result
  try {
    if (!quality(folder)) throw Error('quality')
    const candidate = fingerprint()
    save(join(folder, 'context.json'), {
      number,
      cause,
      started,
      base: digest(join(root, 'summary.json')),
      original: candidate,
      parent: process.pid,
      schedule,
    })
    for (const item of schedule) {
      position = order.indexOf(item)
      console.log(new Date().toISOString(), 'start', file(item))
      const args = ['worker', String(number), String(position)]
      if (item.input === 'p2-source') {
        const child = fork(import.meta.filename, args, { execArgv: options })
        const [code, signal] = await once(child, 'exit')
        assert.equal(code, 0, signal ?? 'P2 source failed')
      } else
        execFileSync(process.execPath, [...options, import.meta.filename, ...args], { stdio: 'inherit' })
    }
    assert.deepEqual(fingerprint(), candidate)
    result = summarize(number, initial)
  } catch (error) {
    // Never infer a safe failure from a transport mismatch. Stop to inspect the first divergence.
    result = { number, quality: position < 0 ? 'fail' : 'unsafe', cause, started, position }
    save(join(folder, 'summary.json'), result)
    const stopped = compareTransports(initial, [...attempts, result])
    if (stopped.reason !== 'continue') save(join(root, 'final.json'), stopped)
    console.error(stopped)
    throw error
  }
  save(join(folder, 'summary.json'), result)
  return compareTransports(initial, [...attempts, result])
}
if (import.meta.main) {
  const [action, arg, position] = process.argv.slice(2)
  if (action === 'worker') {
    assert.ok(schedule.includes(order[Number(position)]))
    await worker(Number(position), undefined, dir(Number(arg)))
  } else {
    assert.ok(['record', 'verify'].includes(action))
    const result = action === 'record' ? await record(arg) : (await replay()).decision
    const final = join(root, 'final.json')
    if (action === 'record' && result.reason !== 'continue') save(final, result)
    if (action === 'verify' && result.reason !== 'continue') assert.deepEqual(result, json(final))
    console.log(JSON.stringify(result, null, 2))
    if (result.reason !== 'complete') process.exitCode = 2
  }
}
