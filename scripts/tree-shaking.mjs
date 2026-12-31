// Run from the repository root. Packages are built in a disposable copy, outside the checkout.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright'
import { baseline, consumer, record, out, save, install } from './tree-shaking-install.mjs'
import { buildDeployment } from './tree-shaking-build.mjs'
import { paths, workerExecution } from './tree-shaking-paths.mjs'

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    from: { type: 'string' },
    round: { type: 'string' },
    attempt: { type: 'string' },
    fresh: { type: 'boolean' },
  },
})
const [command, which] = positionals
const json = (file) => JSON.parse(readFileSync(join(out, file + '.json'), 'utf8'))
const probes = resolve('docs/features/ir-driven-tree-shaking/probes')
const node = (args, cwd = process.cwd()) =>
  execFileSync(process.execPath, args, { cwd, stdio: 'inherit' })
const run = (id) => which === 'all' || which === id
const all = Array.from({ length: 12 }, (_, i) => 'T' + String(i + 1).padStart(2, '0'))

function originals(dir) {
  for (const name of ['operation', 'game']) {
    const raw = execFileSync(process.execPath, ['--input-type=module'], {
      cwd: dir,
      input: readFileSync(join(probes, name + '.mjs')),
      encoding: 'utf8',
    })
    assert.equal(raw, readFileSync(join(out, 'P0-' + name + '.log'), 'utf8'), 'P0 ' + name)
    node(['--import', 'tsx', join(probes, name + '.mjs')])
  }
}

function installedSessions(dir) {
  const host = join(dir, 'session-tests')
  mkdirSync(join(host, 'tests'), { recursive: true })
  writeFileSync(join(host, 'package.json'), '{"type":"module","private":true}')
  execFileSync(
    'npm',
    ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', 'esbuild@0.28.2'],
    { cwd: host },
  )
  const tests = ['recovery', 'live'].map((name) => 'tests/tree-shaking-' + name + '.test.ts')
  for (const file of tests) copyFileSync(file, join(host, file))
  node(['--test', ...tests], host)
  return tests.map((file) => join(host, file))
}

function types(dir, extra) {
  const manifest = JSON.parse(readFileSync(join(dir, 'node_modules/everlight-engine/package.json')))
  const imports = Object.keys(manifest.exports)
    .filter((k) => k.startsWith('./bundle'))
    .map((k, i) => 'import * as api' + i + ' from "everlight-engine' + k.slice(1) + '"')
  assert(imports.length >= 4)
  const file = join(dir, 'deployment-types.mts')
  writeFileSync(
    file,
    [
      ...imports,
      'import * as bundle from "everlight-engine/bundle"',
      'import * as operation from "everlight-engine/operation"',
      'import {z} from "zod"',
      'const inputs={t:z.number()}',
      'const {t}=operation.inputs(inputs)',
      'const p=bundle.operation("wave",operation.math.sin(t),{inputs,from:{module:"./inputs.js",name:"inputs"}})',
      'if(p.ok){const result=bundle.plan(p.value,bundle.target());if(result.ok)bundle.emit(result.value)}',
      '// @ts-expect-error Internal catalog is intentionally private.',
      'import * as hidden from "everlight-engine/bundle/data"',
    ].join('\n'),
  )
  for (const resolution of ['NodeNext', 'Bundler']) {
    execFileSync(
      resolve('node_modules/.bin/tsc'),
      [
        '--ignoreConfig',
        '--noEmit',
        '--strict',
        '--skipLibCheck',
        'false',
        '--types',
        'node',
        '--target',
        'es2023',
        '--module',
        resolution === 'Bundler' ? 'ESNext' : resolution,
        '--moduleResolution',
        resolution,
        file,
        ...extra,
      ],
      { cwd: dir, stdio: 'inherit' },
    )
  }
  return imports.length
}

function cli(dir) {
  const file = join(dir, 'sine.json')
  copyFileSync(join(out, 'sine.json'), file)
  for (const [name, args, term] of [
    ['explanation', ['bundle', 'math.sin@1', '--file', 'sine.json'], 'math.sin@1'],
    ['api', ['api', 'plan', '--module', 'everlight-engine/bundle'], 'everlight-engine/bundle#plan'],
    ...[
      ['@everlight/trajectory/predict', 'predict'],
      ['everlight-engine/time/interval', 'loop'],
      ['@everlight/locomotion/gait', 'stance'],
      ['@everlight/motion/markers', 'event'],
      ['@everlight/motion-inspect/trace', 'dependencies'],
      ['@everlight/motion-policy/numeric', 'project'],
    ].map(([module, fn]) => [fn, ['api', fn, '--module', module], module + '#' + fn]),
  ]) {
    const raw = execFileSync(
      process.execPath,
      ['node_modules/@everlight/cli/dist/everlight.mjs', 'describe', ...args, '--json'],
      { cwd: dir, encoding: 'utf8' },
    )
    const doc = JSON.parse(raw)
    assert(doc.ok && raw.includes(term), raw.slice(0, 400))
    save('cli-' + name, doc)
  }
}

async function test() {
  const progress = { cases: all.filter(run), passed: false, node: process.version }
  save('test-' + which, progress)
  const dir = values.fresh ? await install('consumer') : await consumer('consumer')
  const p0 = await consumer('baseline')
  if (!existsSync(join(out, 'P0.json'))) await baseline(p0)
  progress.packages = json('consumer')
  if (which === 'all' || run('T12')) await baseline(p0)
  originals(dir)
  const tests = ['tests/tree-shaking.test.ts', 'tests/operation-bundle.test.ts']
  if (run('T03') || run('T04') || run('T09'))
    tests.push('tests/tree-shaking-paths.test.ts', 'packages/cli/tests/bundles.test.ts')
  if (run('T05')) tests.push('tests/multi-world-messages.test.ts')
  if (run('T06')) tests.push('tests/operation-once.test.ts')
  if (run('T12')) tests.push('tests/tree-shaking-clock.test.mjs', 'tests/tree-shaking-build.test.mjs')
  if (run('T06') || run('T10'))
    tests.push(
      'tests/tree-shaking-recovery.test.ts',
      ...['recovery-flow', 'tasks', 'error', 'parallel-time', 'deadline', 'snapshot'].map(
        (n) => 'tests/composition-' + n + '.test.ts',
      ),
    )
  if (run('T07')) tests.push('tests/tree-shaking-live.test.ts', 'tests/progressive-model.test.ts')
  node(['--import', 'tsx', '--test', '--test-concurrency=3', ...tests])
  if (run('T09')) node([join(probes, 'bundles.mjs'), '.', '--browser'])
  if (run('T11')) node(['--import', 'tsx', 'scripts/tree-shaking-giraffe.mjs'])
  const extra = run('T06') || run('T07') || run('T10') ? installedSessions(dir) : []
  if (extra.length || run('T09') || run('T01')) progress.types = types(dir, extra)
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    progress.chrome = browser.version()
    if (run('T03') || run('T04') || run('T09')) {
      const sizes = await paths(dir, browser, json('P0').gait)
      save('P1', sizes)
      progress.gait = sizes.stance.leaf.js
    }
    const fixture = join(dir, 'examine.mjs')
    copyFileSync('tests/tree-shaking-consumer.mjs', fixture)
    const { exercise } = await import(pathToFileURL(fixture).href)
    progress.bundles = await exercise({ browser, buildDeployment, workerExecution, run, save })
    if (run('T01') || run('T12') || run('T09')) cli(dir)
  } finally {
    await browser.close()
  }
  progress.passed = true
  save('test-' + which, progress)
  console.log(progress)
}
if (command === 'test' && positionals.length === 2 && (which === 'all' || all.includes(which)))
  await test()
else if (command === 'baseline' && positionals.length === 1) {
  const dir = values.from
    ? record('baseline', resolve(values.from), 'pre-change')
    : await consumer('baseline')
  console.log(await baseline(dir))
} else if (
  command === 'measure' &&
  positionals.length === 1 &&
  ((values.round === 'A' && !values.attempt) || (values.round === 'B' && /^[1-4]$/.test(values.attempt)))
) {
  const { measure } = await import('./tree-shaking-measure.mjs')
  await measure({
    baseline: await consumer('baseline'),
    consumer: await consumer('consumer'),
    round: values.round,
    attempt: values.attempt,
    out,
  })
} else
  throw Error(
    'Usage: baseline [--from <pre-change install>] | test T01..T12|all [--fresh] | measure --round A | measure --round B --attempt 1..4',
  )
