// One P2 baseline. "prepare" rebuilds and checks the 03 control without timing
// the workload. "verify" uses only the archive. "04a" consumes the set on mkdir.
import assert from 'node:assert/strict'
import { execFileSync, fork } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hrtime } from 'node:process'
import { coreHash, environment, git, options, scratch } from './prepare.mjs'
import { hash, json } from './protocol.mjs'
import { checkRow, directory, protocol, recalculate, source, verify } from './p2-protocol.mjs'

const clock = hrtime.bigint
const readyFile = join(scratch, 'p2-ready.json')
const save = (name, data) =>
  writeFileSync(join(directory, name), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
const driver = (name) => 'scripts/interface-intent/' + name + '.mjs'
const digest = (file) => hash(readFileSync(file))
const product = [
  'packages',
  'examples/interface-intent',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'tsconfig.core.json',
  'scripts/runtime-mcp.mjs',
  driver('channels'),
  driver('repeat'),
  'docs/measurements/interface-intent/p2-03',
  'docs/features/interface-intent/p2-expected.json',
]

function revision() {
  assert.equal(
    git('status', '--porcelain', '--untracked-files=all', '--', ...product, 'scripts/interface-intent'),
    '',
  )
  git('diff', '--exit-code', source, 'HEAD', '--', ...product)
  return git('rev-parse', 'HEAD')
}
function fingerprint() {
  const cli = json('artifacts/cli/build.json').files.sort()
  assert.ok(cli.includes('everlight.mjs'))
  return {
    head: revision(),
    environment: {
      ...environment(),
      npm: execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim(),
    },
    driver: digest(driver('p2-sample')),
    core: coreHash('dist/core'),
    cli: hash(JSON.stringify(cli.map((file) => [file, digest(join('artifacts/cli/dist', file))]))),
    mcp: digest('scripts/runtime-mcp.mjs'),
  }
}
function prepare() {
  const start = clock()
  const head = revision()
  const builds = {}
  for (const args of [
    'run build',
    'run check:public-api',
    '--prefix packages/cli run check',
    '--prefix packages/cli run build',
  ]) {
    const begin = clock()
    execFileSync('npm', args.split(' '), { stdio: 'inherit' })
    builds['npm ' + args] = Number(clock() - begin)
  }
  execFileSync(process.execPath, [...options, driver('repeat'), '--verify'], { stdio: 'inherit' })
  const input = fingerprint()
  assert.equal(input.head, head)
  const ready = { input, builds, prepareNs: Number(clock() - start) }
  mkdirSync(scratch, { recursive: true })
  writeFileSync(readyFile, JSON.stringify(ready, null, 2) + '\n')
  console.log(ready)
}

async function worker(run) {
  assert.ok(process.connected && Number.isInteger(run) && run >= 1 && run <= protocol.runs)
  assert.deepEqual(process.execArgv, options)
  const file = join(directory, 'run-' + run + '.jsonl')
  const start = clock()
  const { sample } = await import('./p2-sample.mjs')
  const header = { run, pid: process.pid, initNs: Number(clock() - start) }
  writeFileSync(file, JSON.stringify(header) + '\n', { flag: 'wx' })
  console.log(header)
  for (let index = 0; index < protocol.warmup + protocol.samples; index++) {
    try {
      const row = await sample(index, clock)
      checkRow(row, index)
      appendFileSync(file, JSON.stringify(row) + '\n')
      if ((index + 1) % 10 === 0)
        console.log({ run, completed: index + 1, at: new Date().toISOString() })
    } catch (error) {
      console.error('First failed P2 sample', { run, index })
      throw error
    }
  }
}

async function measure() {
  assert.ok(!existsSync(directory), 'P2 set already started. Use verify.')
  const ready = json(readyFile)
  assert.deepEqual(ready.input, fingerprint())
  mkdirSync(directory)
  let run = 0
  try {
    save('context.json', {
      stage: 'p2-04a',
      started: new Date().toISOString(),
      source,
      protocol,
      ...ready,
    })
    for (run = 1; run <= protocol.runs; run++) {
      const child = fork(import.meta.filename, ['worker', String(run)], { execArgv: options })
      const [code, signal] = await once(child, 'exit')
      assert.equal(code, 0, 'P2 worker failed: ' + (signal ?? code))
    }
    assert.deepEqual(ready.input, fingerprint())
    save('summary.json', recalculate())
    console.log(verify())
  } catch (error) {
    save('incomplete.json', { run, stopped: new Date().toISOString(), code: error.code ?? 'failed' })
    throw error
  }
}

const [mode, arg] = process.argv.slice(2)
if (mode === 'verify') console.log(JSON.stringify(verify(), null, 2))
else if (mode === 'prepare') prepare()
else if (mode === '04a') await measure()
else if (mode === 'worker') await worker(Number(arg))
else throw Error('Usage: node scripts/interface-intent/p2-measure.mjs prepare|04a|verify')
