// Build into an isolated source tree. The consumer is a sibling, never a child of the repository.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  cpSync,
  symlinkSync,
  realpathSync,
  statSync,
} from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

export const out = resolve('artifacts/tree-shaking')
const json = (file) => JSON.parse(readFileSync(file, 'utf8'))
const fileHash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
export const save = (name, value) => {
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, name + '.json'), JSON.stringify(value, null, 2) + '\n')
}
const root = process.cwd()
function run(cwd, command, args) {
  execFileSync(command, args, { cwd, stdio: 'inherit' })
}
function sourceList() {
  return [
    ...new Set(
      execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
        encoding: 'utf8',
        maxBuffer: 64 << 20,
      })
        .split('\0')
        .filter((f) => f && !f.startsWith('.worktrees/') && existsSync(f)),
    ),
  ].sort()
}
export function stamp() {
  const hash = createHash('sha256')
  for (const file of sourceList().filter((f) =>
    /^(?:packages\/[^/]+\/(?:src\/|package.json|tsconfig)|scripts\/(?!tree-shaking)|package(-lock)?.json|tsconfig|examples\/giraffe-spin\/)/.test(
      f,
    ),
  )) {
    if (statSync(file).isFile()) hash.update(file + '\0' + fileHash(file))
  }
  return hash.digest('hex')
}
export async function install(label) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'everlight-tree-')))
  const src = join(temp, 'source'),
    dir = join(temp, 'consumer'),
    packs = join(temp, 'packs')
  for (const p of [src, dir, packs]) mkdirSync(p)
  const revision = stamp()
  for (const file of sourceList()) {
    const dest = join(src, file)
    mkdirSync(dirname(dest), { recursive: true })
    cpSync(file, dest, { recursive: true })
  }
  symlinkSync(join(root, 'node_modules'), join(src, 'node_modules'), 'dir')
  run(src, 'npm', ['run', 'package:core'])
  if (label !== 'baseline') run(src, 'npm', ['--prefix', 'packages/cli', 'run', 'build'])
  run(src, join(src, 'node_modules/.bin/tsc'), ['-p', 'tsconfig.motion.json'])
  run(src, process.execPath, ['scripts/motion-packages.mjs'])
  const names = [
    'trajectory',
    'locomotion',
    'contact',
    'articulation',
    'pose',
    'motion',
    'motion-inspect',
    'motion-runtime',
    'motion-policy',
  ]
  run(src, 'npm', [
    'pack',
    '--offline',
    '--ignore-scripts',
    '--silent',
    '--pack-destination',
    packs,
    ...names.map((n) => './packages/' + n),
  ])
  const core = join(
    src,
    'artifacts',
    'everlight-engine-' + json(join(src, 'package.json')).version + '.tgz',
  )
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  run(dir, 'npm', [
    'install',
    '--offline',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    core,
    ...(label === 'baseline'
      ? []
      : readdirSync(join(src, 'artifacts/cli'))
          .filter((n) => n.endsWith('.tgz'))
          .map((n) => join(src, 'artifacts/cli', n))),
    ...readdirSync(packs).map((n) => join(packs, n)),
    'zod@4.6.7',
    '@types/node@26.6.12',
  ])
  assert.equal(stamp(), revision, 'sources changed during build')
  return record(label, dir, revision)
}
// Include installed contents, not just package versions, when reusing a consumer.
function installedHash(dir) {
  const hash = createHash('sha256')
  const files = Object.keys(json(join(dir, 'package-lock.json')).packages)
    .filter((name) => name.startsWith('node_modules/'))
    .sort()
  for (const folder of files) {
    const root = join(dir, folder)
    if (!existsSync(root)) continue
    for (const name of readdirSync(root, { recursive: true }).sort()) {
      if (!/\.(?:[cm]?js|ts|json)$/.test(name)) continue
      const path = join(root, name)
      if (statSync(path).isFile()) hash.update(folder + '/' + name + '\0' + fileHash(path))
    }
  }
  return hash.digest('hex')
}
export function record(label, dir, revision) {
  dir = realpathSync(dir)
  const pkg = join(dir, 'node_modules/everlight-engine')
  assert.equal(realpathSync(pkg), pkg)
  const data = {
    dir,
    revision,
    installed: installedHash(dir),
    lock: fileHash(join(dir, 'package-lock.json')),
    core: fileHash(join(pkg, 'package.json')),
    node: process.version,
    esbuild: json('node_modules/esbuild/package.json').version,
  }
  if (label === 'baseline')
    assert(!json(join(pkg, 'package.json')).exports['./bundle'], 'P0 must precede implementation')
  else assert(json(join(pkg, 'package.json')).exports['./bundle'])
  save(label, data)
  return dir
}
export async function consumer(label) {
  const path = join(out, label + '.json')
  if (existsSync(path)) {
    const item = json(path)
    if (
      existsSync(join(item.dir, 'package-lock.json')) &&
      fileHash(join(item.dir, 'package-lock.json')) === item.lock &&
      fileHash(join(item.dir, 'node_modules/everlight-engine/package.json')) === item.core &&
      item.node === process.version &&
      item.esbuild === json('node_modules/esbuild/package.json').version &&
      installedHash(item.dir) === item.installed &&
      (label === 'baseline' || item.revision === stamp())
    )
      return item.dir
  }
  if (label === 'baseline') {
    const cache = join(out, 'p0')
    if (!existsSync(join(cache, 'package-lock.json')))
      throw Error('Missing P0. Run baseline --from <pre-change consumer> first.')
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'everlight-reference-')))
    const dir = join(root, 'original')
    mkdirSync(dir)
    const lock = json(join(cache, 'package-lock.json'))
    // Recreate the original relative npm paths so the lock and optional peers are identical.
    for (const { resolved, integrity } of Object.values(lock.packages)) {
      if (!resolved?.startsWith('file:')) continue
      const dest = resolve(dir, resolved.slice(5))
      assert(dest.startsWith(root + '/') && dest.endsWith('.tgz'))
      const path = join(cache, resolved.split('/').at(-1))
      assert.equal(
        'sha512-' + createHash('sha512').update(readFileSync(path)).digest('base64'),
        integrity,
      )
      mkdirSync(dirname(dest), { recursive: true })
      cpSync(path, dest)
    }
    for (const name of ['package.json', 'package-lock.json']) cpSync(join(cache, name), join(dir, name))
    run(dir, 'npm', ['ci', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'])
    return record(label, dir, 'restored-' + fileHash(join(cache, 'package-lock.json')))
  }
  return install(label)
}
export async function baseline(dir) {
  const probe = resolve('docs/features/ir-driven-tree-shaking/probes')
  for (const name of ['operation', 'game']) {
    const stdout = execFileSync(process.execPath, ['--input-type=module'], {
      cwd: dir,
      input: readFileSync(join(probe, name + '.mjs')),
      encoding: 'utf8',
    })
    writeFileSync(join(out, 'P0-' + name + '.log'), stdout)
  }
  const metrics = {}
  for (const [name, header] of Object.entries({
    root: 'import {trajectory} from "@everlight/trajectory"',
    leaf: 'import * as trajectory from "@everlight/trajectory/predict"',
    gait: 'import {gait} from "@everlight/locomotion"',
  })) {
    const contents =
      header +
      ';globalThis.sample=(...args)=>' +
      (name === 'gait' ? 'gait.stance' : 'trajectory.predict') +
      '(...args)'
    const result = await build({
      absWorkingDir: dir,
      stdin: { contents, resolveDir: dir },
      target: 'es2021',
      platform: 'browser',
      bundle: true,
      format: 'iife',
      write: false,
      minify: true,
      metafile: true,
    })
    const bytes = result.outputFiles[0].contents
    metrics[name] = {
      js: bytes.length,
      gzip9: gzipSync(bytes, { level: 9 }).length,
      files: Object.entries(Object.values(result.metafile.outputs)[0].inputs)
        .filter(([, v]) => v.bytesInOutput > 0)
        .map(([k]) => k),
    }
  }
  assert(
    metrics.root.js > metrics.leaf.js && metrics.root.files.length > metrics.leaf.files.length,
    'wide entry negative control',
  )
  await assert.rejects(
    build({
      absWorkingDir: dir,
      stdin: {
        contents: 'import {missing} from "@everlight/trajectory/predict";globalThis.f = missing',
        resolveDir: dir,
      },
      bundle: true,
      write: false,
      logLevel: 'silent',
    }),
    /No matching export/,
  )
  save('P0', metrics)
  return metrics
}
