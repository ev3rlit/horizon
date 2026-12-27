// The 03 handoff is a worktree, including local files. Never substitute a clean HEAD.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hrtime } from 'node:process'
import { coreHash, environment, git, options, scratch } from './prepare.mjs'
import { coreHash as treeHash } from '../interface-bound/prepare.mjs'
import { base, before, controls, hash, json, protocol } from './protocol.mjs'

const clock = hrtime.bigint
const digest = (path) => hash(readFileSync(path))
const command = (program, args) => execFileSync(program, args, { encoding: 'utf8' })
const directFiles = ['direct.ts', 'scout-domain.ts', 'shop-network.ts']
const directRoot = 'examples/interface-intent'
const paths = [
  'tsconfig.json',
  'tsconfig.core.json',
  'examples/studio/worlds/01-boreal.json',
  'docs/features/spatial-editor/boreal.workspace.json',
  ...['archives', 'protocol', 'prepare', 'measure'].map(
    (name) => 'scripts/interface-intent/integrated-' + name + '.mjs',
  ),
]

export function fingerprint() {
  const manifest = readFileSync(join(base, 'integrated-03/inputs.sha256'), 'utf8')
  assert.equal(hash(manifest), '2a5a394f74560f637127302aaa9d87fcacb6d553781d9da16aadb2879da859f2')
  for (const line of manifest.trimEnd().split('\n')) {
    const [expected, file] = line.split('  ')
    assert.equal(digest(file), expected, file)
  }
  const cli = json('artifacts/cli/build.json').files.sort()
  const result = {
    head: git('rev-parse', 'HEAD'),
    environment: environment(),
    npm: command('npm', ['--version']).trim(),
    manifest: hash(manifest),
    files: Object.fromEntries(paths.map((path) => [path, digest(path)])),
    engine: treeHash('packages/engine/src', '.ts'),
    editor: treeHash('packages/editor/src', '.ts'),
    cliSource: treeHash('packages/cli/src', '.ts'),
    core: coreHash('dist/core'),
    cli: hash(JSON.stringify(cli.map((file) => [file, digest(join('artifacts/cli/dist', file))]))),
  }
  assert.equal(result.core, 'e1e181e11f66fad23b858dc330f8701c8be092947e555c64d3ffee25c1abad79')
  assert.equal(result.cli, '6a5b45f134fb58645b39036e86d8ac2cc2de5616b0ca8ac8b2e136d73553c33c')
  return result
}

export function verifySetup(tmp, original) {
  assert.deepEqual(fingerprint(), original)
  for (const name of ['before', 'off']) {
    const dir = join(tmp, name, 'control')
    assert.equal(
      coreHash(join(dir, 'packages/engine/src')),
      name === 'before' ? controls.beforeJs : original.core,
    )
    for (const file of directFiles)
      assert.equal(digest(join(dir, directRoot, file)), digest(join(directRoot, file)))
  }
}

// Rebuild outside every sample. Historical references and the 03 artifacts must
// reproduce byte-for-byte before consuming the single measurement set.
export function prepare() {
  const start = clock()
  const original = fingerprint()
  const context = json(join(base, '04b-1/context.json'))
  const bound = json(join(base, 'bound/04b-1/context.json'))
  for (const owner of [context, bound]) {
    assert.deepEqual(owner.environment, original.environment)
    assert.deepEqual(owner.protocol, protocol)
    assert.deepEqual(owner.direct, context.direct)
    assert.deepEqual(owner.demo, context.demo)
  }
  assert.equal(
    digest('scripts/interface-intent/sample.mjs'),
    digest('scripts/interface-bound/sample.mjs'),
  )
  assert.deepEqual(json(join(base, 'p2-04a/context.json')).input.environment, {
    ...original.environment,
    npm: original.npm,
  })
  assert.deepEqual(
    json(join(base, 'bound/p2-04a/context.json')).original.environment,
    original.environment,
  )

  mkdirSync(scratch, { recursive: true })
  const tmp = mkdtempSync(join(scratch, 'integrated-'))
  const dir = join(tmp, 'before')
  const archive = join(tmp, 'before.tar')
  mkdirSync(dir)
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
  command('tar', ['-xf', archive, '-C', dir])
  const builds = []
  for (const [program, ...args] of [
    ['node_modules/.bin/tsc', '-p', join(dir, 'tsconfig.core.json')],
    ['npm', 'run', 'package:core'],
    ['npm', '--prefix', 'packages/cli', 'run', 'build'],
  ]) {
    const begin = clock()
    execFileSync(program, args, { stdio: 'inherit' })
    builds.push({ command: [program, ...args].join(' '), ns: Number(clock() - begin) })
  }
  const run = (file) => hash(command(process.execPath, [...options, file]))
  for (const name of ['before', 'off']) {
    const control = join(tmp, name, 'control')
    mkdirSync(join(control, directRoot), { recursive: true })
    mkdirSync(join(control, 'packages/engine'), { recursive: true })
    symlinkSync(
      resolve(name === 'before' ? dir : '.', 'dist/core'),
      join(control, 'packages/engine/src'),
      'dir',
    )
    for (const file of directFiles) copyFileSync(join(directRoot, file), join(control, directRoot, file))
    assert.equal(run(join(control, directRoot, 'direct.ts')), controls.direct)
  }
  assert.equal(run(join(directRoot, 'direct.ts')), controls.direct)
  assert.equal(run(join(directRoot, 'headless.ts')), controls.demo)
  verifySetup(tmp, original)
  return { tmp, original, before, controls, builds, prepareNs: Number(clock() - start) }
}
