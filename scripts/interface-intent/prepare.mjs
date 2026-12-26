import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { arch, cpus, platform, release, totalmem } from 'node:os'
import { join, resolve } from 'node:path'
import { hrtime } from 'node:process'
import { before, controls, hash, source } from './protocol.mjs'

const clock = hrtime.bigint
const require = createRequire(import.meta.url)
export const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
export const options = ['--import', 'tsx']
export const scratch = 'artifacts/interface-intent'

export function environment() {
  assert.ok(
    !process.env.NODE_OPTIONS && !process.env.TSX_TSCONFIG_PATH,
    'Use default Node and tsx options',
  )
  return {
    platform: platform(),
    release: release(),
    arch: arch(),
    cpu: cpus()[0].model,
    logical: cpus().length,
    memoryBytes: totalmem(),
    node: process.version,
    v8: process.versions.v8,
    tsx: require('tsx/package.json').version,
    typescript: require('typescript/package.json').version,
    zod: require('zod/package.json').version,
    options,
    lock: hash(readFileSync('package-lock.json')),
  }
}

// Hash the sorted executable files only. Declarations and source maps carry build paths.
export function coreHash(dir) {
  const h = createHash('sha256')
  for (const file of readdirSync(dir, { recursive: true })
    .filter((p) => p.endsWith('.js'))
    .sort())
    h.update(file + '\0').update(readFileSync(join(dir, file)))
  return h.digest('hex')
}

export function requireCleanSource() {
  const paths = [
    'packages/engine/src',
    'examples/interface-intent',
    'scripts/interface-intent',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'tsconfig.core.json',
  ]
  assert.equal(
    git('status', '--porcelain', '--untracked-files=all', '--', ...paths),
    '',
    'Commit the measured source first',
  )
  git(
    'diff',
    '--exit-code',
    source,
    'HEAD',
    '--',
    'examples/interface-intent',
    'tsconfig.json',
    'tsconfig.core.json',
  )
  return git('rev-parse', 'HEAD')
}

function prepare() {
  const head = requireCleanSource()
  const start = clock()
  mkdirSync(scratch, { recursive: true })
  const tmp = mkdtempSync(join(scratch, 'build-'))
  const build = {}
  const run = (file) => execFileSync(process.execPath, [...options, file], { encoding: 'utf8' })
  // Rebuild both snapshots identically, without checking out or writing to either source tree.
  for (const [name, ref] of [
    ['before', before],
    ['off', head],
  ]) {
    const dir = join(tmp, name)
    const archive = join(tmp, name + '.tar')
    mkdirSync(dir)
    git(
      'archive',
      '--format=tar',
      '-o',
      archive,
      ref,
      'packages/engine/src',
      'tsconfig.json',
      'tsconfig.core.json',
      'package.json',
    )
    execFileSync('tar', ['-xf', archive, '-C', dir])
    const begin = clock()
    execFileSync('node_modules/.bin/tsc', ['-p', join(dir, 'tsconfig.core.json')], { stdio: 'inherit' })
    const buildNs = Number(clock() - begin)
    const core = join(dir, 'dist/core')
    const js = coreHash(core)
    if (name === 'before') assert.equal(js, controls.beforeJs)
    build[name] = { ref, js, buildNs }
    const examples = join(dir, 'control/examples/interface-intent')
    const engine = join(dir, 'control/packages/engine')
    mkdirSync(examples, { recursive: true })
    mkdirSync(engine, { recursive: true })
    symlinkSync(resolve(core), join(engine, 'src'), 'dir')
    for (const file of ['direct.ts', 'scout-domain.ts', 'shop-network.ts'])
      copyFileSync(join('examples/interface-intent', file), join(examples, file))
    assert.equal(hash(run(join(examples, 'direct.ts'))), controls.direct)
  }
  const direct = run('examples/interface-intent/direct.ts')
  const demo = run('examples/interface-intent/headless.ts')
  assert.equal(hash(direct), controls.direct)
  assert.equal(hash(demo), controls.demo)
  const ready = {
    tmp,
    source,
    before,
    head,
    environment: environment(),
    build,
    prepareNs: Number(clock() - start),
    direct: JSON.parse(direct),
    demo: JSON.parse(demo),
  }
  writeFileSync(join(scratch, 'ready.json'), JSON.stringify(ready, null, 2) + '\n')
  console.log({ head, build, prepareNs: ready.prepareNs, direct: hash(direct), demo: hash(demo) })
}

if (process.argv[1] === import.meta.filename) prepare()
