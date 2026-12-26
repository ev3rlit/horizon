// One immutable slot per attempt. A crash before completion still consumes the slot.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, realpathSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { cpus, hostname, release, totalmem } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { emptyTargets, improves, met, trials, type Targets, type Trial } from './p3-measure-cost.js'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
export function host(root: string) {
  assert.equal(realpathSync('.'), realpathSync(repo), 'Run from the modeling worktree root')
  const main = dirname(realpathSync(resolve(repo, git('rev-parse', '--git-common-dir'))))
  for (const base of [realpathSync(repo), main])
    assert.ok(root !== base && !root.startsWith(base + sep), 'Use an external evidence directory')
  assert.equal(
    git(
      'status',
      '--porcelain',
      '--untracked-files=all',
      '--',
      'packages/engine',
      'packages/rendering',
      'examples/procedural-modeling',
      'docs/features/procedural-modeling/verification',
      'package.json',
      'package-lock.json',
    ),
    '',
    'Measurement inputs must match HEAD',
  )
  return {
    root,
    build: git('rev-parse', 'HEAD'),
    node: process.version,
    machine: hostname(),
    os: release(),
    cpu: cpus()[0].model,
    memory: totalmem(),
    platform: process.platform,
    arch: process.arch,
  }
}
export type Config = ReturnType<typeof host>
export type Run = {
  config: Config
  status: 'running' | 'failed' | 'complete'
  started: string
  trial?: Trial
  targets?: Targets
  error?: string
  digest?: string
}
type Kind = 'check' | 'trial'
export const slot = (root: string, kind: Kind, index: number) =>
  join(root, 'p3-' + kind + '-' + (index + 1))
export function load<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8'))
}
export function save(path: string, value: unknown) {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
}

function digest(dir: string, kind: Kind) {
  const data = kind === 'trial' ? join(dir, 'capture') : dir
  const hash = createHash('sha256')
  for (const file of readdirSync(data).sort()) {
    if (file === 'run.json') continue
    const bytes = readFileSync(join(data, file))
    hash.update(JSON.stringify([file, bytes.length])).update(bytes)
  }
  return hash.digest('hex')
}

export function history(root: string, kind: Kind) {
  const dirs = readdirSync(root).filter((name) => name.startsWith('p3-' + kind + '-'))
  assert.ok(dirs.length <= (kind === 'trial' ? trials.length : 3), 'Attempt limit exceeded')
  return dirs.map((_, i) => {
    const dir = slot(root, kind, i)
    const run = load<Run>(join(dir, 'run.json'))
    assert.equal(run.config.root, root)
    if (run.status === 'complete')
      assert.equal(run.digest, digest(dir, kind), 'Changed evidence in ' + dir)
    return run
  })
}

export function selectCheck(checks: Run[]) {
  assert.ok(checks.length > 0 && checks.length <= 3, 'Need one baseline and at most two candidates')
  let chosen = 0
  const builds = new Set<string>()
  for (const [i, check] of checks.entries()) {
    const { build } = check.config
    assert.deepEqual(check.config, { ...checks[0].config, build })
    assert.ok(!builds.has(build), 'Duplicate candidate')
    builds.add(build)
    if (i) assert.ok(!met(checks[chosen].targets!), 'Experiment after reaching all targets')
    if (i && check.status === 'failed') continue
    assert.equal(check.status, 'complete', 'Interrupted preflight')
    const t = check.targets
    assert.ok(t && Object.values(t).every((n) => Number.isSafeInteger(n) && n >= 0))
    assert.deepEqual(Object.keys(t).sort(), Object.keys(emptyTargets()).sort())
    if (i && improves(checks[chosen].targets!, t)) chosen = i
  }
  return chosen
}

export function checkOrder(runs: Run[], config: Config) {
  assert.ok(runs.length <= trials.length, 'GPU attempt limit exceeded')
  for (const [i, row] of runs.entries()) {
    assert.equal(
      row.status,
      'complete',
      'Stop at GPU attempt ' + (i + 1) + ': ' + (row.error ?? row.status),
    )
    assert.deepEqual(row.config, config)
    assert.deepEqual(row.trial, trials[i])
  }
  return trials[runs.length]
}

export async function reserve(
  config: Config,
  kind: Kind,
  index: number,
  execute: (dir: string) => Promise<Targets | undefined>,
) {
  const dir = slot(config.root, kind, index)
  const run: Run = {
    config,
    started: new Date().toISOString(),
    status: 'running',
    trial: kind === 'trial' ? trials[index] : undefined,
  }
  const path = join(dir, 'run.json')
  mkdirSync(dir)
  save(path, run)
  function finish() {
    const pending = join(dir, 'pending.json')
    save(pending, run)
    renameSync(pending, path)
  }
  try {
    run.targets = await execute(dir)
    assert.deepEqual(host(config.root), config, 'Build changed during measurement')
    run.digest = digest(dir, kind)
    run.status = 'complete'
    finish()
    return run
  } catch (error) {
    run.status = 'failed'
    run.error = String(error)
    finish()
    throw error
  }
}
