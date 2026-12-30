import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, renameSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join, dirname } from 'node:path'
import { cpus, availableParallelism, totalmem, release, loadavg } from 'node:os'
import { here, root, work, archive, hash, read, baseline, plan, build, knownFiles } from './study.mjs'
import { inputId } from '../identity.mjs'

const cmd = (bin, ...args) => execFileSync(bin, args, { cwd: root, encoding: 'utf8' }).trim()
const power = () => cmd('pmset', '-g', 'batt').split('\n')[0]
export const stamp = () => ({
  at: new Date().toISOString(),
  load: loadavg(),
  power: power(),
  thermal: cmd('pmset', '-g', 'therm'),
})
export function reserve(label) {
  knownFiles()
  const path = join(work, '../active.lock')
  mkdirSync(work, { recursive: true })
  writeFileSync(path, JSON.stringify({ pid: process.pid, label }), { flag: 'wx' })
  const unlock = () => {
    if (existsSync(path) && read(path).pid === process.pid) rmSync(path)
  }
  process.once('exit', unlock)
  return unlock
}
export function save(path, receipt) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path + '.next', gzipSync(JSON.stringify(receipt)), { flag: 'wx' })
  renameSync(path + '.next', path)
}
export function metadata(name, files) {
  const { hashes, inputs } = read(join(here, 'bundles.json'))[name]
  for (const [k, id] of Object.entries(hashes)) assert.equal(hash(join(work, name, k + '.mjs')), id)
  const head = cmd('git', 'rev-parse', 'HEAD')
  assert.equal(head, baseline.revision)
  assert.equal(inputId(root), build.tree)
  assert.equal(hash(join(root, 'package-lock.json')), baseline.lockfile.sha256)
  const [family, platform] = name.split('-').slice(-2)
  const machine = {
    node: process.version,
    os: process.platform,
    release: release(),
    arch: process.arch,
    cpu: cpus()[0].model,
    threads: availableParallelism(),
    memory: totalmem(),
  }
  for (const [k, v] of Object.entries(machine)) assert.equal(v, baseline.machine[k], k)
  assert.deepEqual(process.execArgv, ['--expose-gc'])
  assert(!process.env.NODE_OPTIONS)
  const started = stamp()
  assert(started.power.includes('AC Power'))
  const scripts = Object.fromEntries(
    ['plan.json', 'bundles.json', 'study.mjs', 'prepare.mjs', 'environment.mjs', ...files].map(
      (file) => [file, hash(join(here, file))],
    ),
  )
  return {
    stage: plan.stage,
    head,
    source: build.source,
    tree: build.tree,
    baseline: baseline.build.sha256,
    hashes,
    inputs,
    scripts,
    conditionSet: hash(join(archive, 'conditions.mjs')),
    ...machine,
    args: process.execArgv,
    cores: machine.threads,
    v8: process.versions.v8,
    tsc: baseline.packages.typescript,
    family,
    platform,
    power: started.power,
    thermal: started.thermal,
    started,
    pilot: false,
    units: 'us',
    isolation: platform === 'web',
    originMs: performance.timeOrigin,
  }
}
export function fileBytes(bundle) {
  return readFileSync(join(work, bundle, 'main.mjs'))
}
