// Reconstruct before/after inputs outside the working sources. The older
// measurement scripts and their frozen file digests remain untouched.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'
import { inputId, inputs } from '../identity.mjs'
import { here, root, work, read, hash } from './prepare.mjs'

const { builds, patches } = read(join(here, 'builds.json'))
const previous = read(join(here, '../campaigns.json'))
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit' })
function reverse(dir, file, sha) {
  assert.equal(hash(file), sha)
  run('git', ['apply', '--no-index', '--directory=' + relative(root, dir), '-R', file])
}
mkdirSync(work, { recursive: true })
assert.equal(inputId(root), builds.C2.tree)
const dir = mkdtempSync(join(work, 'restore-'))
try {
  for (const key of inputs) cpSync(join(root, key), join(dir, key), { recursive: true })
  for (const name of ['C2', 'C1']) {
    assert.equal(inputId(dir), builds[name].tree)
    reverse(dir, join(here, name + '.patch'), patches[name])
  }
  assert.equal(inputId(dir), previous.B3.tree)
  for (const record of Object.values(previous).reverse())
    if (record.adopted) reverse(dir, join(here, '..', record.patch), record.patchSha256)
  assert.equal(inputId(dir), previous.A.tree)
  const first = join(work, '../A')
  if (!existsSync(first)) {
    run(join(root, 'node_modules/.bin/tsc'), [
      '-p',
      join(dir, 'tsconfig.core.json'),
      '--outDir',
      join(dir, 'core'),
    ])
    renameSync(dir, first)
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
run(process.execPath, [join(here, '../build.mjs'), '--restore'])
for (const name of ['B3', 'C1', 'C2']) run(process.execPath, [join(here, 'prepare.mjs'), name])
