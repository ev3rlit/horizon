// Recreate the frozen P0, integrated A and recorded 04B attempts. Work only
// under dist, never check out, restore or rewrite a working source file.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { inputs, inputId } from './identity.mjs'
import { campaigns } from './campaign.mjs'
import { sealed, sha } from './verify.mjs'

const here = import.meta.dirname
const root = resolve(here, '../../../..')
const base = JSON.parse(readFileSync(join(here, '../03/baseline.json')))
const mode = process.argv[2] ?? '--restore'
assert(['--restore', '--verify', '--rebuild'].includes(mode))
const temporary = mode === '--rebuild'
const work = join(root, 'dist')
mkdirSync(work, { recursive: true })
const out = temporary ? mkdtempSync(join(work, 'multicore-rebuild-')) : work
const path = (stage) =>
  stage === 'P0' ? join(out, 'multicore-03/baseline') : join(out, 'multicore-04', stage)
const hashTree = (dir) => {
  const h = createHash('sha256')
  const list = readdirSync(dir, { recursive: true })
    .filter((f) => f.endsWith('.js'))
    .sort()
  for (const f of list)
    h.update(f)
      .update('\0')
      .update(readFileSync(join(dir, f)))
      .update('\0')
  return [h.digest('hex'), list.length]
}
function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'], ...opts })
}
function patch(stage, dest, reverse = false) {
  const plan = campaigns[stage]
  const file = join(here, plan.patch)
  assert.equal(sha(readFileSync(file)), plan.patchSha256)
  run('git', [
    'apply',
    '--no-index',
    '--directory=' + relative(root, dest),
    ...(reverse ? ['-R'] : []),
    file,
  ])
}
function build(stage) {
  const prior = stage === 'P0',
    dest = path(stage)
  const plan = campaigns[stage]
  const dir = prior ? join(dest, 'source') : dest
  if (!existsSync(dest)) {
    assert(mode !== '--verify', 'missing ' + stage)
    mkdirSync(dir, { recursive: true })
    if (prior) {
      const tar = run('git', ['archive', base.revision, '--', ...inputs], {
        stdio: ['ignore', 'pipe', 'inherit'],
        maxBuffer: 64 * 1024 * 1024,
      })
      run('tar', ['-xf', '-', '-C', dir], { input: tar, stdio: ['pipe', 'inherit', 'inherit'] })
    } else {
      const from = stage === 'A' ? root : path(plan.base)
      for (const name of inputs) cpSync(join(from, name), join(dir, name), { recursive: true })
      if (stage === 'A') {
        for (const [name, change] of Object.entries(campaigns).reverse())
          if (change.adopted) patch(name, dir, true)
      } else patch(stage, dir)
    }
    run(join(root, 'node_modules/.bin/tsc'), [
      '-p',
      join(dir, 'tsconfig.core.json'),
      '--outDir',
      join(dest, 'core'),
    ])
  }
  const [id, count] = hashTree(join(dest, 'core'))
  assert.equal(id, prior ? base.build.sha256 : plan.source, stage + ' JS')
  if (prior) assert.equal(count, base.build.jsFiles)
  else assert.equal(inputId(dir), plan.tree, stage + ' source inputs')
  console.log(stage, count, id)
}
try {
  sealed()
  assert.equal(sha(readFileSync(join(root, 'package-lock.json'))), base.lockfile.sha256)
  assert.equal(process.version, base.machine.node)
  for (const [pkg, version] of Object.entries(base.packages)) {
    const info = JSON.parse(readFileSync(join(root, 'node_modules', pkg, 'package.json')))
    assert.equal(info.version, version, pkg)
  }
  for (const name of ['P0', ...Object.keys(campaigns)]) build(name)
} finally {
  if (temporary) rmSync(out, { recursive: true, force: true })
}
