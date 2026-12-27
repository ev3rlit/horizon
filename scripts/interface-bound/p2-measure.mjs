import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hrtime } from 'node:process'
import { coreHash, environment, git, manifest, options, scratch } from './prepare.mjs'
import { base, hash, json } from './protocol.mjs'
import { checkSample, plan, recalculate } from './p2-protocol.mjs'

const clock = hrtime.bigint
const dir = join(base, 'p2-04a')
const ready = join(scratch, 'p2-04a/ready.json')
const save = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
const hashes = (files) => Object.fromEntries(files.map((file) => [file, hash(readFileSync(file))]))

// The parent imports TypeScript via tsx. CLI and MCP children use the compiled engine.
function snapshot() {
  return {
    head: git('rev-parse', 'HEAD'),
    environment: environment(),
    source: {
      ...manifest(),
      cli: coreHash('packages/cli/src', '.ts'),
      adapters: hashes([
        'packages/cli/package.json',
        'packages/cli/tsconfig.json',
        'packages/cli/build.mjs',
        'scripts/runtime-interface.mjs',
        'scripts/runtime-mcp.mjs',
      ]),
    },
    tools: hashes(
      ['prepare.mjs', 'protocol.mjs', 'p2-sample.ts', 'p2-protocol.mjs', 'p2-measure.mjs'].map(
        (file) => 'scripts/interface-intent/' + file,
      ),
    ),
    binaries: { core: coreHash('dist/core'), cli: coreHash('artifacts/cli/dist', '.mjs') },
  }
}

function prepare() {
  assert.ok(!existsSync(dir), 'The P2 baseline has already started')
  const original = snapshot()
  const build = []
  for (const args of [
    ['run', 'build:core'],
    ['--prefix', 'packages/cli', 'run', 'build'],
  ]) {
    const start = clock()
    execFileSync('npm', args, { stdio: 'inherit' })
    build.push({ command: ['npm', ...args].join(' '), ns: Number(clock() - start) })
  }
  // P2 03 has already built both packages. Require the exact tested JS again.
  assert.deepEqual(snapshot(), original)
  mkdirSync(join(scratch, 'p2-04a'), { recursive: true })
  writeFileSync(ready, JSON.stringify({ original, build }, null, 2) + '\n')
  console.log({ build, binaries: original.binaries })
}

async function worker(run) {
  const context = json(join(dir, 'context.json'))
  assert.ok(Number.isInteger(run) && run >= 1 && run <= plan.runs)
  assert.equal(process.ppid, context.parent)
  assert.deepEqual(process.execArgv, options)
  assert.deepEqual(environment(), context.original.environment)
  const file = join(dir, 'run-' + run + '.jsonl')
  const init = clock()
  const { runP2Sample } = await import('./p2-sample.ts')
  const header = { run, pid: process.pid, initNs: Number(clock() - init) }
  writeFileSync(file, JSON.stringify(header) + '\n', { flag: 'wx' })
  for (let index = 0; index < plan.warmup + plan.samples; index++) {
    const marks = []
    const before = clock()
    const sample = await runP2Sample((event) => marks.push([event, clock()]))
    const after = clock()
    assert.deepEqual(
      marks.map(([event]) => event),
      ['start', 'end'],
    )
    const [[, start], [, end]] = marks
    const row = {
      index,
      setupNs: Number(start - before),
      readsNs: Number(end - start),
      finishNs: Number(after - end),
      ...sample,
    }
    checkSample(row, index)
    appendFileSync(file, JSON.stringify(row) + '\n')
    if ((index + 1) % 10 === 0) console.log(new Date().toISOString(), { run, completed: index + 1 })
  }
}

function measure() {
  assert.ok(!existsSync(dir), 'Set already started. Use verify to read the saved data.')
  const { original, build } = json(ready)
  assert.deepEqual(snapshot(), original)
  // Exclusive creation consumes the single attempt before launching any child.
  mkdirSync(dir)
  let run = 0
  try {
    save(join(dir, 'context.json'), {
      stage: 'p2-04a',
      started: new Date().toISOString(),
      parent: process.pid,
      plan,
      original,
      build,
    })
    for (run = 1; run <= plan.runs; run++) {
      execFileSync(process.execPath, [...options, import.meta.filename, 'worker', String(run)], {
        stdio: 'inherit',
      })
      assert.deepEqual(snapshot(), original)
    }
    const summary = recalculate(dir)
    save(join(dir, 'summary.json'), summary)
    return summary
  } catch (error) {
    // Leave the prefix intact. Never put the actual private response into a report.
    save(join(dir, 'stopped.json'), {
      run,
      stopped: new Date().toISOString(),
      code: error.code ?? error.status ?? 'failed',
    })
    throw error
  }
}

export function verify(folder = dir) {
  const actual = recalculate(folder)
  assert.deepEqual(actual, json(join(folder, 'summary.json')))
  return actual
}

if (process.argv[1] === import.meta.filename) {
  const [command, run] = process.argv.slice(2)
  if (command === 'prepare') prepare()
  else if (command === 'worker') await worker(Number(run))
  else {
    assert.ok(command === 'measure' || command === 'verify', 'Use prepare, measure or verify')
    console.log(JSON.stringify(command === 'verify' ? verify() : measure(), null, 2))
  }
}
