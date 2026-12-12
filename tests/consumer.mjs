import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const { name, version } = JSON.parse(await readFile('package.json', 'utf8'))
const tarball = resolve('artifacts', name + '-' + version + '.tgz')
const root = await mkdtemp(join(tmpdir(), 'astra-consumer-'))
try {
  await writeFile(join(root, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  const npm = (...args) =>
    execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd: root, encoding: 'utf8' })
  npm('install', '--ignore-scripts', '--no-audit', '--no-fund', tarball)
  const tree = JSON.parse(npm('ls', '--json', '--all'))
  assert.deepEqual(Object.keys(tree.dependencies), [name])
  assert.deepEqual(Object.keys(tree.dependencies[name].dependencies).sort(), ['jsonc-parser', 'zod'])
  const guide = await readFile('docs/core.ko.md', 'utf8')
  const sample = guide.split('```js\n')[1].split('```')[0]
  await writeFile(join(root, 'survey.mjs'), sample)
  const run = (script) => execFileSync(process.execPath, [script], { cwd: root, encoding: 'utf8' })
  const output = run('survey.mjs')
  assert.match(output, /Boreal Reach/)
  assert.match(output, /294912 3351/)
  const both = run('node_modules/astra-engine/examples/headless.mjs')
  assert.match(both, /Boreal Reach/)
  assert.match(both, /Solace Basin/)
  console.log(
    'PASS isolated ESM consumer and headless runtime with only schema and JSON diagnostics dependencies',
  )
} finally {
  await rm(root, { recursive: true, force: true })
}
