// After npm run package:core, run node tests/semantic-consumer.mjs [engine.tgz].
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const bundle = resolve(
  process.argv[2] ?? join(root, 'artifacts', 'everlight-engine-' + version + '.tgz'),
)
const cwd = await mkdtemp(join(await realpath(tmpdir()), 'semantic-consumer-'))
const tsc = join(root, 'node_modules/typescript/bin/tsc')
const run = (program, ...args) =>
  execFileSync(program, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
const npm = (...args) =>
  run('npm', ...args, '--offline', '--ignore-scripts', '--cache', join(cwd, 'cache'), '--silent').trim()

// Only public imports. The fixture is compiled and executed outside the repository.
const source = `
import { input, pattern } from 'everlight-engine'
import { compile, type Document } from 'everlight-engine/input'
import { declarationReader, declarationWriter } from 'everlight-engine/authoring'
import * as device from 'everlight-engine/device'
import { bindInput } from 'everlight-engine/gameplay'
import { overlay, mountCanvas, paintCanvas } from '@everlight/game-ui/canvas'
import { connect } from '@everlight/game-ui/keyboard'
import type { Result } from 'everlight-engine/result'

function take<T>(result: Result<T>): T {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
function rejected(result: Result<unknown>) {
  if (result.ok) throw Error('Invalid declaration accepted')
  return [result.error.code, result.error.path]
}
const key: 'keyboard.KeyW' = device.keyboard(device.Key.W)
const literal: 'keyboard.KeyW' = device.keyboard('KeyW')
const channel = take(device.source(device.catalog, 'keyboard', 'KeyW'))
const move = input.action('Move', { type: 'vector2', aggregate: 'move', unit: 'm' })
const doc: Document = input.define({
  actions: [move],
  contexts: [input.context('Character', {
    mappings: [input.bind('forward', key, move, { transform: { direction: [0, 1] } })],
  })],
})
const reader = declarationReader(compile)
const json = take(reader.json(take(declarationWriter('json')(doc))))
const yaml = take(reader.yaml(take(declarationWriter('yaml')(json.document))))
const plans = [take(compile(doc)), json, yaml]
const results = plans.map((plan) => {
  const session = take(input.open(plan))
  try {
    for (const [sequence, atUs, value] of [[1, 1000, true], [2, 3000, false]] as const)
      take(session.submit({ sourceId: 'Board', sourceEpoch: 1, channel, sequence, atUs, value }))
    const { events, processed } = take(session.advance(10000))
    return { document: plan.document, events, processed, final: session.state('Move')?.value }
  } finally {
    session.close()
  }
})
const invalid = (patch: object) => {
  const draft = structuredClone(doc)
  Object.assign(draft.contexts[0].mappings[0], patch)
  return rejected(compile(draft))
}
const errors = [
  invalid({ from: 'keyboard.KeyWW' }),
  invalid({ transform: { direction: [0, 1, 0] } }),
  invalid({ transform: { direction: [0, 1], unit: 'px' } }),
  invalid({ unexpected: true }),
]
const exportsPresent = [bindInput, overlay, mountCanvas, paintCanvas, connect, pattern.hold]
  .every(fn => typeof fn === 'function')
console.log(JSON.stringify({ keys: [key, literal, channel], doc, results, errors, exportsPresent }))
`

try {
  const ui = join(cwd, 'game-ui')
  await mkdir(ui)
  await copyFile(join(root, 'packages/game-ui/package.json'), join(ui, 'package.json'))
  run(
    process.execPath,
    tsc,
    '-p',
    join(root, 'packages/game-ui/tsconfig.build.json'),
    '--outDir',
    join(ui, 'dist'),
  )
  await writeFile(join(cwd, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  const deps = [
    'zod',
    '@noble/hashes',
    'jsonc-parser',
    'temporal-spec',
    'temporal-utils',
    'temporal-polyfill',
    'yaml',
  ]
  const local = [ui, ...deps.map((name) => join(root, 'node_modules', name))]
  npm('install', '--no-audit', '--no-fund', bundle, ...local.map((dir) => join(cwd, npm('pack', dir))))

  await writeFile(join(cwd, 'consumer.ts'), source)
  const flags = [
    '--module',
    'NodeNext',
    '--moduleResolution',
    'NodeNext',
    '--target',
    'ES2023',
    '--strict',
    '--noEmitOnError',
  ]
  const files = run(process.execPath, tsc, ...flags, '--listFiles', 'consumer.ts')
  for (const name of ['input', 'device', 'pattern'])
    assert.ok(files.includes('node_modules/everlight-engine/dist/core/' + name + '/index.d.ts'))
  assert.ok(files.includes('node_modules/@everlight/game-ui/dist/canvas.d.ts'))
  assert.ok(!files.includes('packages/engine/src/'))
  await writeFile(
    join(cwd, 'typo.ts'),
    "import { keyboard } from 'everlight-engine/device'\nkeyboard('KeyWW')\n",
  )
  assert.throws(
    () => run(process.execPath, tsc, ...flags, '--noEmit', 'typo.ts'),
    (error) => /typo\.ts\(2,\d+\): error TS2345:.*KeyWW/.test(error.stdout),
  )
  const report = JSON.parse(
    run(process.execPath, '--permission', '--allow-fs-read=' + cwd, 'consumer.js'),
  )
  assert.ok(report.exportsPresent)
  assert.deepEqual(report.keys, Array(3).fill('keyboard.KeyW'))
  assert.equal(report.results.length, 3)
  for (const row of report.results) {
    assert.deepEqual(row.document, report.doc)
    assert.deepEqual(row.events, report.results[0].events)
    assert.equal(row.processed, 2)
    assert.deepEqual(row.final, [0, 0])
    assert.deepEqual(
      row.events.map((e) => [e.actionId, e.phase, e.atUs, e.after, e.causes[0].mapping]),
      [
        ['Move', 'started', 1000, [0, 0], 'Character.forward'],
        ['Move', 'triggered', 1000, [0, 1], 'Character.forward'],
        ['Move', 'completed', 3000, [0, 0], 'Character.forward'],
      ],
    )
  }
  const mapping = ['contexts', 0, 'mappings', 0]
  assert.deepEqual(report.errors, [
    ['input.channel', [...mapping, 'from']],
    ['input.type', [...mapping, 'to']],
    ['input.unit', [...mapping, 'to']],
    ['input.field', [...mapping, 'unexpected']],
  ])
  console.log(
    'I13 passed: offline core + game-ui install, strict NodeNext, TS2345, TS/JSON/YAML Move, four rejected mappings',
  )
} finally {
  await rm(cwd, { recursive: true, force: true })
}
