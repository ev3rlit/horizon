// Post-05 comparison only. Reuse disclosed cases without drawing more inputs.
import { cpus, platform, arch, availableParallelism, release, loadavg } from 'node:os'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { copyFileSync, mkdirSync, existsSync, writeFileSync, readFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { gzipSync } from 'node:zlib'
import { root, read, write, sha } from '../04/build.mjs'

const here = import.meta.dirname,
  work = join(root, 'dist/policy-bun')
const dir = resolve(process.env.POLICY_BUN_OUT ?? join(work, 'replay'))
const file = (name) => join(dir, name)
const [action] = process.argv.slice(2)
const bridge = { A: process.execPath, B: 'bun' },
  runtime = { A: 'node', B: 'bun' }
const sys = () => ({
  node: process.version,
  bun: execFileSync('bun', ['--revision'], { cwd: work, encoding: 'utf8' }).trim(),
  logical: availableParallelism(),
  cpu: cpus()[0].model,
  system: [platform(), release(), arch()],
})
const frozen = read(join(here, '../05/manifest.json'))
const variants = { E2: ['S', 'D'], E3: ['S', 'G', 'D'], E5: ['S', 'R', 'B'] }
const rows = []
for (const [id, policies] of Object.entries(variants)) {
  const { settings } = frozen.rows.find((row) => row.id === id)
  for (const policy of policies)
    for (const [i, order] of ['AB', 'BA', 'BA', 'AB'].entries())
      rows.push({
        key: 'B-' + String(rows.length + 1).padStart(3, '0'),
        id,
        policy,
        settings,
        repeat: i + 1,
        order,
      })
}
const build = read(join(work, 'build.json'))
function validate() {
  assert.equal(build.archive, frozen.builds.F1.archive)
  for (const [name, hash] of Object.entries(build.sources))
    assert.equal(sha(join(root, name)), hash, name)
  for (const [name, hash] of Object.entries(build.bundles))
    assert.equal(sha(join(work, name + '.mjs')), hash)
  assert.equal(sha(join(work, 'child.mjs')), sha(join(here, 'child.mjs')))
}
function execute(side, trial, short = false) {
  const before = new Date().toISOString(),
    load = loadavg()
  const t = performance.now()
  const proc = spawnSync(bridge[side], ['child.mjs', JSON.stringify(trial), short ? 'short' : 'full'], {
    cwd: work,
    encoding: 'utf8',
    maxBuffer: 128 * 1024 ** 2,
    timeout: 120000,
  })
  const processMs = performance.now() - t,
    after = new Date().toISOString()
  const meta = { before, after, load, processMs, exit: proc.status }
  if (proc.status !== 0 || proc.signal)
    return { ...meta, error: String(proc.error ?? proc.stderr ?? proc.signal).slice(-1800) }
  return { ...meta, ...JSON.parse(proc.stdout) }
}
const proof = {}
for (const name of [
  'build.mjs',
  'run.mjs',
  'child.mjs',
  'observer.mjs',
  'worker.mjs',
  '../05/manifest.json',
  '../05/inputs-F1.json',
])
  proof[name] = sha(join(here, name))
if (action === 'prepare') {
  mkdirSync(dir, { recursive: true })
  assert(!existsSync(file('manifest.json')))
  copyFileSync(join(here, 'child.mjs'), join(work, 'child.mjs'))
  validate()
  const environment = sys()
  const checks = []
  for (const side of ['A', 'B']) {
    const profile = execute(side, null)
    assert(!profile.error, profile.error)
    assert.equal(profile.environment.logical, environment.logical)
    assert.equal(
      profile.runtimeVersion,
      side === 'A' ? environment.node.slice(1) : environment.bun.split('+')[0],
    )
    assert.deepEqual(profile.ir, read(join(here, '../05/freeze.json')).ir)
    for (const row of rows.filter((x) => x.repeat === 1)) {
      const trial = { ...row, side, runtime: runtime[side] }
      const result = execute(side, trial, true)
      assert(!result.error, result.error)
      const expected = row.policy === 'S' ? 0 : row.id === 'E2' ? 9 : row.id === 'E3' ? 4 : 2
      assert.equal(result.life.created, expected)
      assert.equal(result.life.ended, expected)
      assert.equal(result.decisions[0].after.actual, expected)
      const hash = result.audit[0].world?.actual ?? result.audit[0].batch.actual
      const previous = checks.find((x) => x.id === row.id)
      if (previous) assert.equal(hash, previous.hash)
      checks.push({ runtime: trial.runtime, id: row.id, policy: row.policy, workers: expected, hash })
      console.log(trial.runtime, row.id, row.policy, expected)
    }
  }
  const consumer = resolve(process.env.POLICY_BUN_ACCEPT ?? join(root, 'dist/policy-05/accept'))
  const acceptance = {}
  for (const side of ['A', 'B']) {
    const result = JSON.parse(
      execFileSync(bridge[side], [join(here, '../03/node.mjs')], {
        cwd: consumer,
        encoding: 'utf8',
        timeout: 120000,
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    )
    const { node, ...fields } = result
    const { node: prior, ...reference } = read(join(here, '../05/node.json'))
    assert.deepEqual(fields, reference)
    acceptance[runtime[side]] = { reportedNodeVersion: node, ...fields }
  }
  write(file('acceptance.json'), { environment, acceptance, checks })
  write(file('build.json'), build)
  write(file('manifest.json'), {
    created: new Date().toISOString(),
    environment,
    runtime,
    proof,
    build: sha(file('build.json')),
    acceptance: sha(file('acceptance.json')),
    rows,
  })
  console.log('sealed', sha(file('manifest.json')))
} else if (action === 'measure') {
  const config = read(file('manifest.json')),
    manifest = sha(file('manifest.json'))
  assert.deepEqual(config.rows, rows)
  assert.deepEqual(config.environment, sys())
  assert.deepEqual(config.proof, proof)
  assert.deepEqual(build, read(file('build.json')))
  assert.equal(config.build, sha(file('build.json')))
  assert.equal(config.acceptance, sha(file('acceptance.json')))
  validate()
  for (const sub of ['data', 'ledger']) mkdirSync(file(sub), { recursive: true })
  for (const row of rows) {
    const path = (side) => file('data/' + row.key + '-' + side + '.json.gz')
    const record = file('ledger/' + row.key + '.json')
    if (existsSync(record)) {
      assert.equal(read(record).manifest, manifest)
      assert([...row.order].every((side) => existsSync(path(side))))
      continue
    }
    write(record, { manifest, key: row.key, at: new Date().toISOString(), load: loadavg() })
    for (const side of row.order) {
      const trial = { ...row, side, runtime: runtime[side] }
      const r = execute(side, trial)
      writeFileSync(path(side), gzipSync(JSON.stringify({ trial, manifest, ...r })), { flag: 'wx' })
      if (r.error) console.error(row.key, side, r.error)
      else
        console.log(
          row.key,
          row.id,
          row.policy,
          trial.runtime,
          Math.round(r.finish - r.start - r.probeMs),
          r.life.created,
          r.life.ended,
        )
    }
  }
} else throw Error('prepare | measure')
