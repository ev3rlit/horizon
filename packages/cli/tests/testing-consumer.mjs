import assert from 'node:assert/strict'
import { copyFile, readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'

// The host copies published examples into a clean project. The example itself
// runs with filesystem access restricted to this installed dependency tree.
export async function verifyTesting({ root, dir, execute, cli }) {
  const modules = join(dir, 'node_modules')
  const installed = join(modules, '@everlight/cli')
  for (const name of ['health.tests.yaml', 'wrong-hit.tests.yaml', 'health.mts']) {
    const from = join(installed, 'examples', name)
    assert.deepEqual(
      await readFile(from),
      await readFile(join(root, 'docs/features/testing-framework/examples', name)),
    )
    await copyFile(from, join(dir, name))
  }
  const dirPath = await realpath(dir)
  for (const [name, path] of [
    ['everlight-engine/testing', 'everlight-engine/dist/core/testing/index.js'],
    ['everlight-engine/composition', 'everlight-engine/dist/core/composition/index.js'],
    ['@everlight/cli', '@everlight/cli/dist/index.mjs'],
  ]) {
    const actual = execute(process.execPath, [
      '--input-type=module',
      '-e',
      `import {fileURLToPath} from 'node:url'; console.log(fileURLToPath(import.meta.resolve('${name}')))`,
    ]).trim()
    assert.equal(await realpath(actual), join(dirPath, 'node_modules', path))
  }
  for (const file of [
    'index.js',
    'index.d.ts',
    'world.js',
    'schema.js',
    'calculation.js',
    'fixture.js',
    'report.js',
    'checks.js',
  ]) {
    const path = join('dist/core/testing', file)
    assert.deepEqual(
      await readFile(join(modules, 'everlight-engine', path)),
      await readFile(join(root, path)),
    )
  }
  execute(process.execPath, [
    join(root, 'node_modules/typescript/bin/tsc'),
    '--noEmit',
    '--strict',
    '--target',
    'es2023',
    '--module',
    'NodeNext',
    'health.mts',
  ])
  const sdk = JSON.parse(
    execute(process.execPath, ['--permission', '--allow-fs-read=' + dirPath, 'health.mts']),
  )
  assert.deepEqual(
    sdk.normal.cases.map((c) => c.trace.map((f) => f.values['Player.hp'])),
    [
      [100, 70, 70],
      [100, 100],
    ],
  )
  const ok = cli(['run', 'test', '-f', 'health.tests.yaml'])
  assert.deepEqual(ok.value, sdk.normal)
  const wrong = cli(['run', 'test', '-f', 'wrong-hit.tests.yaml'], 1)
  assert.deepEqual(wrong.observed, sdk.failed)
  assert.deepEqual(wrong.error.path, ['tests', 0, 'checks', 1])
  assert.equal(wrong.locations[0].file, 'wrong-hit.tests.yaml')
  const again = cli(['run', 'test', 'hit', '-f', 'wrong-hit.tests.yaml'], 1)
  assert.deepEqual(again.observed, sdk.retry)
  assert.equal(again.observed.total, 1)
  assert.deepEqual(
    again.observed.cases[0].failures.map((f) => [f.tick, f.cursor, f.target, f.expected, f.actual]),
    [[500000, 1, 'Player.hp', 70, 80]],
  )
  console.log('D3 PASS installed SDK, declarations and CLI: hit at 500000 us, expected 70, actual 80')
}
