// 04 only. Run once with the shared external evidence root, never with a fresh root for a retry.
import { deepStrictEqual } from 'node:assert'
import { execFileSync, fork } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { cpus, hostname, release, totalmem } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  compileModelSource,
  distanceSphere,
  extractVolumeSurface,
  sampleVolume,
  workshopV3,
} from '../../packages/engine/src/modeling/index.js'
import { EngineFault } from '../../packages/engine/src/result.js'
import { acquireLock } from './measure-evidence.js'
import { sphereSource, verifyUnitSphere } from './p4-volume.js'

const spacings = [0.125, 0.0625, 0.125, 0.0625, 0.125, 0.0625]
const maxRSS = 2 ** 30,
  maxMs = 30000
const root = fileURLToPath(new URL('../../', import.meta.url))
type Facts = ReturnType<typeof verifyUnitSphere> & { ms: number; peakBytes: number }
type Record = {
  attempt: number
  status: 'running' | 'failed' | 'complete'
  spacing: number
  facts?: Facts
}

function measure(dir: string, spacing: number) {
  const source = sphereSource(spacing)
  const plan = compileModelSource(source, workshopV3)
  if (!plan.ok) throw new EngineFault(plan.error)
  const [a, b, c] = plan.value.calls.map((call) => call.step)
  if (a.use !== 'distance.sphere@1' || b.use !== 'volume.sample@1' || c.use !== 'volume.surface@1')
    throw Error('Unexpected sphere plan')
  const grid = sampleVolume(b.options, distanceSphere(a.options))
  const start = performance.now()
  const { part, report } = extractVolumeSurface(c.options, grid)
  const ms = performance.now() - start
  const checked = verifyUnitSphere(part.solid, spacing)
  writeFileSync(join(dir, 'surface.json'), JSON.stringify({ solid: part.solid, report }), { flag: 'wx' })
  const facts = { ...checked, ms, peakBytes: process.resourceUsage().maxRSS * 1024 }
  writeFileSync(join(dir, 'facts.json'), JSON.stringify(facts), { flag: 'wx' })
}

/** Validate the original six-attempt ledger. An interruption consumes its slot and stops the run. */
export function summarizeVolumes(rows: readonly Record[]) {
  if (rows.length > spacings.length) throw Error('P4 attempt limit exceeded')
  for (const [i, row] of rows.entries()) {
    const f = row.facts
    if (
      row.attempt !== i + 1 ||
      row.spacing !== spacings[i] ||
      row.status !== 'complete' ||
      !f ||
      f.spacing !== row.spacing ||
      !(f.vertices > 0 && f.triangles > 0 && f.volume > 0 && f.error >= 0 && f.error <= row.spacing) ||
      !Array.isArray(f.pin) ||
      !f.pin.length ||
      f.rays.length !== 6 ||
      !f.rays.every((d) => Number.isFinite(d) && d > 0 && Math.abs(d - 1) <= row.spacing) ||
      !(f.peakBytes > 0 && f.peakBytes <= maxRSS && f.ms >= 0 && f.ms <= maxMs)
    )
      throw Error('Invalid or interrupted P4 attempt ' + (i + 1))
    if (i % 2 && !(f.volumeError <= rows[i - 1].facts!.volumeError))
      throw Error('Fine grid lost volume accuracy')
    if (i >= 2) deepStrictEqual(f.pin, rows[i - 2].facts!.pin, 'The selected face changed')
  }
  if (rows.length !== spacings.length) return
  return [0.125, 0.0625].map((spacing) => {
    const forGrid = rows.filter((r) => r.spacing === spacing)
    function stats(key: 'ms' | 'peakBytes') {
      const [min, median, max] = forGrid.map((row) => row.facts![key]).sort((a, b) => a - b)
      return { min, median, max }
    }
    return { spacing, ms: stats('ms'), peakBytes: stats('peakBytes') }
  })
}

async function supervise(dir: string, h: number) {
  const started = performance.now()
  const worker = fork(fileURLToPath(import.meta.url), ['--child', dir, String(h)], {
    execArgv: ['--import', 'tsx'],
  })
  let fault = ''
  function stop(message: string) {
    if (!fault) fault = message
    worker.kill('SIGKILL')
  }
  const timeout = setTimeout(() => stop('P4 exceeded 30 s'), maxMs)
  const rss = setInterval(() => {
    if (!worker.pid) return
    try {
      const value = Number(
        execFileSync('ps', ['-o', 'rss=', '-p', String(worker.pid)], {
          encoding: 'utf8',
          timeout: 300,
          stdio: ['ignore', 'pipe', 'ignore'],
        }),
      )
      if (!Number.isFinite(value)) stop('Invalid child RSS')
      else if (value * 1024 > maxRSS) stop('P4 exceeded 1 GiB')
    } catch (e) {
      // A process can exit between the polling tick and ps. Fail closed if it is still running.
      setImmediate(() => {
        if (worker.exitCode === null && worker.signalCode === null) stop('RSS read failed ' + String(e))
      })
    }
  }, 100)
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      worker.once('error', reject)
      worker.once('exit', resolve)
    })
    if (fault || code !== 0 || performance.now() - started > maxMs)
      throw Error(fault || 'P4 process failed or timed out')
    const facts: Facts = JSON.parse(readFileSync(join(dir, 'facts.json'), 'utf8'))
    if (!(facts.peakBytes <= maxRSS)) throw Error('P4 child peak exceeded 1 GiB')
    return facts
  } finally {
    clearInterval(rss)
    clearTimeout(timeout)
  }
}

async function run(directory: string) {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  const frozen = {
    root: realpathSync(directory),
    build: git('rev-parse', 'HEAD'),
    node: process.version,
    machine: hostname(),
    os: release(),
    cpu: cpus()[0].model,
    memory: totalmem(),
    platform: process.platform,
    arch: process.arch,
  }
  const config = { ...frozen, maxMs, maxRSS }
  if (
    config.cpu !== 'Apple M1 Max' ||
    config.platform !== 'darwin' ||
    config.memory !== 32 * 2 ** 30 ||
    config.arch !== 'arm64' ||
    config.node !== 'v24.18.0'
  )
    throw Error('Unexpected P4 measurement host')
  if (
    git(
      'status',
      '--porcelain',
      '--untracked-files=all',
      '--',
      'packages/engine',
      'packages/rendering',
      'examples/procedural-modeling',
      'package.json',
      'package-lock.json',
    )
  )
    throw Error('P4 inputs must match the frozen build')
  // Check permission for RSS monitoring before reserving the first slot.
  const rss = Number(execFileSync('ps', ['-o', 'rss=', '-p', String(process.pid)], { encoding: 'utf8' }))
  if (!(rss > 0)) throw Error('Cannot read P4 process RSS')
  const base = join(frozen.root, 'p4-volume')
  if (base.startsWith(resolve(root) + sep)) throw Error('Output must be outside the worktree')
  const releaseLock = acquireLock(join(frozen.root, '.measure.lock'), { pid: process.pid })
  const path = (i: number) => join(base, 'trial-' + (i + 1))
  try {
    deepStrictEqual(
      JSON.parse(readFileSync(join(frozen.root, 'build.json'), 'utf8')),
      frozen,
      'P3 and P4 must use the same frozen build',
    )
    mkdirSync(base, { recursive: true })
    const consumed = readdirSync(base).filter((n) => n.startsWith('trial-')).length
    const rows: Record[] = []
    for (let i = 0; i < consumed; i++) {
      const old = JSON.parse(readFileSync(join(path(i), 'run.json'), 'utf8'))
      deepStrictEqual(config, old.config, 'Use the original frozen host and build')
      deepStrictEqual(sphereSource(spacings[i]), old.input)
      rows.push(old)
    }
    summarizeVolumes(rows)
    for (let i = consumed; i < spacings.length; i++) {
      const spacing = spacings[i],
        dir = path(i)
      mkdirSync(dir)
      const row: Record = { attempt: i + 1, status: 'running', spacing }
      const meta = { input: sphereSource(spacing), config, started: new Date().toISOString() }
      const save = (error?: string) =>
        writeFileSync(join(dir, 'run.json'), JSON.stringify({ ...meta, ...row, error }) + '\n')
      save()
      try {
        row.facts = await supervise(dir, spacing)
        if (
          i >= 2 &&
          !readFileSync(join(dir, 'surface.json')).equals(
            readFileSync(join(path(i - 2), 'surface.json')),
          )
        )
          throw Error('Topology, coordinates or provenance changed for grid ' + spacing)
        row.status = 'complete'
        rows.push(row)
        summarizeVolumes(rows)
        save()
      } catch (error) {
        row.status = 'failed'
        save(String(error))
        throw error
      }
    }
    console.log(JSON.stringify(summarizeVolumes(rows)))
  } finally {
    releaseLock()
  }
}

if (import.meta.main) {
  const [mode, dir, h] = process.argv.slice(2)
  if (mode === '--child' && process.send) measure(dir, Number(h))
  else if (mode === '--measure' && dir) await run(dir)
  else throw Error('04 only: --measure <shared-existing-evidence-root>')
}
