// Rebuild historical measurements after integrating onto a newer main. Never
// run git apply on the checkout, even when it contains unrelated local edits.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { inputs, inputId } from '../04/identity.mjs'

const here = import.meta.dirname
const root = resolve(here, '../../../..')
const docs = 'docs/features/multicore-execution'
const load = (file) => JSON.parse(readFileSync(join(here, file)))
const p0 = load('../03/baseline.json')
const c2 = load('../04/checkpoint/builds.json').builds.C2
const deps = realpathSync(join(root, 'node_modules'))
// Keep esbuild's recorded ../../node_modules path stable.
const base = join(dirname(deps), 'dist')
mkdirSync(base, { recursive: true })
const tmp = mkdtempSync(join(base, 'multicore-history-'))
const git = (...args) => execFileSync('git', args, { cwd: root, maxBuffer: 64 * 1024 * 1024 })
const blob = (x) =>
  createHash('sha1')
    .update('blob ' + x.length + '\0')
    .update(x)
    .digest('hex')
const env = {
  ...process.env,
  GIT_DIR: git('rev-parse', '--absolute-git-dir').toString().trim(),
  GIT_WORK_TREE: tmp,
  GIT_OPTIONAL_LOCKS: '0',
}
function run(cmd, args, input) {
  execFileSync(cmd, args, { cwd: tmp, env, input, stdio: ['pipe', 'inherit', 'inherit'] })
}
try {
  const archive = git('archive', p0.revision, '--', ...inputs, 'package-lock.json')
  run('tar', ['-xf', '-'], archive)
  for (const [name, id] of Object.entries(load('inputs.json'))) {
    assert.match(id, /^[a-f0-9]{40}$/)
    assert(!name.split('/').includes('..') && inputs.some((p) => name === p || name.startsWith(p + '/')))
    const path = join(root, name)
    const local = existsSync(path) ? readFileSync(path) : null
    const data = local && blob(local) === id ? local : git('cat-file', 'blob', id)
    assert.equal(blob(data), id)
    mkdirSync(dirname(join(tmp, name)), { recursive: true })
    writeFileSync(join(tmp, name), data)
  }
  run('git', ['apply', '--no-index', '-'], gunzipSync(readFileSync(join(here, 'C2.patch.gz'))))
  assert.equal(inputId(tmp), c2.tree)
  console.log('C2', c2.tree)
  symlinkSync(deps, join(tmp, 'node_modules'))
  cpSync(join(root, docs), join(tmp, docs), { recursive: true })
  if (!process.argv.includes('--source-only')) {
    for (const file of ['checkpoint/restore', 'verify-bundles', 'checkpoint/compatibility'])
      run(process.execPath, [docs + '/04/' + file + '.mjs'])
  }
  if (process.argv.includes('--keep')) console.log('Restored in', tmp)
} finally {
  if (!process.argv.includes('--keep')) rmSync(tmp, { recursive: true, force: true })
}
