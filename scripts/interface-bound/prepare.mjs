import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  cpSync,
  existsSync,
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
export function coreHash(dir, suffix = '.js') {
  const h = createHash('sha256')
  for (const file of readdirSync(dir, { recursive: true })
    .filter((p) => p.endsWith(suffix))
    .sort())
    h.update(file + '\0').update(readFileSync(join(dir, file)))
  return h.digest('hex')
}

// Include untracked 03 modules. A commit ID alone would silently benchmark the old core.
export function manifest(root = '.') {
  const dir = 'examples/interface-intent'
  const paths = [
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'tsconfig.core.json',
    ...readdirSync(join(root, dir))
      .filter((name) => name.endsWith('.ts'))
      .map((name) => join(dir, name)),
  ]
  return {
    engine: coreHash(join(root, 'packages/engine/src'), '.ts'),
    files: Object.fromEntries(paths.sort().map((name) => [name, hash(readFileSync(join(root, name)))])),
  }
}

export function tools() {
  return Object.fromEntries(
    ['prepare', 'measure', 'protocol', 'sample'].map((name) => [
      name,
      hash(readFileSync(new URL('./' + name + '.mjs', import.meta.url))),
    ]),
  )
}

function prepare() {
  const head = git('rev-parse', 'HEAD')
  const snapshot = manifest()
  const fingerprint = hash(JSON.stringify(snapshot))
  const start = clock()
  mkdirSync(scratch, { recursive: true })
  const tmp = mkdtempSync(join(scratch, 'build-'))
  const build = {}
  const run = (file) => execFileSync(process.execPath, [...options, file], { encoding: 'utf8' })
  for (const [name, ref] of [
    ['before', before],
    ['off', fingerprint],
  ]) {
    const dir = join(tmp, name)
    mkdirSync(dir)
    if (name === 'before') {
      const archive = join(tmp, 'before.tar')
      git(
        'archive',
        '--format=tar',
        '-o',
        archive,
        before,
        'packages/engine/src',
        'tsconfig.json',
        'tsconfig.core.json',
        'package.json',
      )
      execFileSync('tar', ['-xf', archive, '-C', dir])
    } else {
      for (const path of ['packages/engine/src', ...Object.keys(snapshot.files)]) {
        cpSync(path, join(dir, path), { recursive: true })
      }
      assert.deepEqual(manifest(dir), snapshot)
    }
    const begin = clock()
    execFileSync('node_modules/.bin/tsc', ['-p', join(dir, 'tsconfig.core.json')], { stdio: 'inherit' })
    const buildNs = Number(clock() - begin)
    const core = join(dir, 'dist/core')
    const js = coreHash(core)
    if (name === 'before') assert.equal(js, controls.beforeJs)
    else if (ref === source) assert.equal(js, controls.sourceJs)
    // Use the preserved pre-feature binary when available. A clean checkout can
    // reconstruct its exact JS bytes from the archived revision instead.
    const original = 'artifacts/ii/before-core'
    const preserved = name === 'before' && existsSync(original)
    if (preserved) assert.equal(coreHash(original), js)
    build[name] = { ref, js, buildNs, preserved }
    const examples = join(dir, 'control/examples/interface-intent')
    const engine = join(dir, 'control/packages/engine')
    mkdirSync(examples, { recursive: true })
    mkdirSync(engine, { recursive: true })
    symlinkSync(resolve(preserved ? original : core), join(engine, 'src'), 'dir')
    for (const file of ['direct.ts', 'scout-domain.ts', 'shop-network.ts'])
      copyFileSync(join('examples/interface-intent', file), join(examples, file))
    assert.equal(hash(run(join(examples, 'direct.ts'))), controls.direct)
  }
  assert.deepEqual(manifest(), snapshot)
  const direct = run('examples/interface-intent/direct.ts')
  const demo = run('examples/interface-intent/headless.ts')
  assert.equal(hash(direct), controls.direct)
  assert.equal(hash(demo), controls.demo)
  const ready = {
    tmp,
    source,
    before,
    head,
    manifest: snapshot,
    tools: tools(),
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
