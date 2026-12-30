// Each child uses one measurement session from warm-up to final checkpoint.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
  readdirSync,
} from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { cpus, availableParallelism, loadavg, platform, arch, release } from 'node:os'
import { root, sha, hash, write, read } from '../04/build.mjs'
import { schedule, protocol } from './plan.mjs'
const here = import.meta.dirname,
  work = join(root, 'dist/policy-steady')
const dir = resolve(process.env.STEADY_OUT ?? join(work, 'replay'))
const path = (name) => join(dir, name)
const [action] = process.argv.slice(2)
const executables = { node: process.execPath, bun: 'bun' }
const env = () => ({
  cpu: cpus()[0].model,
  logical: availableParallelism(),
  system: [platform(), release(), arch()],
  node: process.versions.node,
  bun: execFileSync('bun', ['--revision'], { encoding: 'utf8', cwd: work }).trim(),
})
const power = () => {
  try {
    return execFileSync('pmset', ['-g', 'batt'], { encoding: 'utf8' })
      .replace(/\(id=\d+\)/, '')
      .trim()
  } catch {
    return 'unavailable'
  }
}
const stamp = () => ({ at: new Date().toISOString(), load: loadavg() })
const build = read(join(work, 'build.json'))
const files = Object.fromEntries(
  [
    'build.mjs',
    'main.mjs',
    'child.mjs',
    'run.mjs',
    'plan.mjs',
    '../bun/build.json',
    '../05/draw.json',
  ].map((n) => [n, sha(join(here, n))]),
)
function validate() {
  const prior = read(join(here, '../bun/build.json'))
  assert.equal(build.archive, prior.archive)
  assert.equal(build.bundles.worker, prior.bundles.worker)
  for (const [p, v] of Object.entries(build.dependencies)) assert.equal(v, prior.dependencies[p], p)
  for (const [p, v] of Object.entries(build.sources)) assert.equal(sha(join(root, p)), v, p)
  for (const [p, v] of Object.entries(build.bundles)) assert.equal(sha(join(work, p + '.mjs')), v, p)
  assert.equal(sha(join(work, 'child.mjs')), files['child.mjs'])
}
function execute(row, side) {
  const trial = { ...row, side, policy: side === 'S' ? 'S' : row.multi }
  const target = join(work, 'tmp-' + process.pid + '-' + row.key + '-' + side + '.json')
  assert(!existsSync(target))
  const before = stamp()
  const result = spawnSync(executables[row.runtime], ['child.mjs', JSON.stringify(trial), target], {
    cwd: work,
    encoding: 'utf8',
    timeout: protocol.timeoutSeconds * 1000,
    maxBuffer: 1024 * 1024 * 8,
  })
  const after = stamp()
  if (result.status !== 0 || result.signal || !existsSync(target)) {
    return {
      trial,
      before,
      after,
      exit: result.status,
      error: String(result.error ?? result.stderr ?? result.signal).slice(-3000),
    }
  }
  const { output, ...data } = read(target)
  unlinkSync(target)
  const text = JSON.stringify(output)
  const receipt = hash(text)
  return { ...data, before, after, exit: result.status, receipt, text }
}
function check(data, environment) {
  const { trial: t, hostInfo: h, allocations: a, life, samples, duration, publicNumbers } = data
  assert(!data.error, data.error)
  assert.equal(h.logical, environment.logical)
  assert.equal(h.runtimeVersion, environment[t.runtime].split('+')[0])
  const n = t.side === 'S' ? 0 : t.width
  assert.equal(a.prime.launched, n)
  assert.equal(a.open.actual, n)
  assert.equal(a.open.reused, n)
  assert.equal(a.open.launched, 0)
  assert.equal(life.created, n)
  assert.equal(life.ended, n)
  assert.equal(a.closed.activeSlots, n)
  assert.equal(a.final.actual, n)
  assert.notEqual(a.closed.learning, 'failure')
  assert.equal(duration.length, t.ticks + t.warm)
  assert(duration.every((x) => x > 0))
  assert(publicNumbers.every((v, i) => v === i + 1 + (t.id === 'E2' ? t.prelude + 2 : 0)))
  const last = samples.at(-1)
  for (const k of ['used', 'bytes', 'pending', 'live', 'retiring', 'idle']) assert.equal(last[k], 0)
}
const zip = (target, text) => writeFileSync(target, gzipSync(text), { flag: 'wx' })
const unpack = (p) => JSON.parse(gunzipSync(readFileSync(p)))
if (action === 'prepare') {
  mkdirSync(dir, { recursive: true })
  assert(!existsSync(path('manifest.json')))
  copyFileSync(join(here, 'child.mjs'), join(work, 'child.mjs'))
  validate()
  const environment = env()
  assert.equal(environment.logical, 10)
  const pilot = [],
    receipts = {}
  for (const row of schedule(true)) {
    for (const side of row.order) {
      const r = execute(row, side)
      check(r, environment)
      assert.equal((receipts[row.id] ??= r.receipt), r.receipt)
      pilot.push({
        key: row.key,
        id: row.id,
        runtime: row.runtime,
        side,
        receipt: r.receipt,
        decision: r.allocations.closed,
        life: r.life,
        final: r.samples.at(-1),
      })
      console.log('pilot', row.id, row.runtime, side, r.life.created, r.allocations.open.reused)
    }
  }
  write(path('preflight.json'), pilot)
  write(path('build.json'), build)
  write(path('manifest.json'), {
    environment,
    created: stamp(),
    power: power(),
    files,
    build: sha(path('build.json')),
    pilot: sha(path('preflight.json')),
    protocol,
    rows: schedule(),
  })
  console.log('sealed', sha(path('manifest.json')))
} else if (action === 'measure') {
  const frozen = read(path('manifest.json')),
    manifest = sha(path('manifest.json'))
  validate()
  assert.deepEqual(frozen.files, files)
  assert.deepEqual(frozen.rows, schedule())
  assert.deepEqual(frozen.protocol, protocol)
  assert.deepEqual(frozen.environment, env())
  assert.deepEqual(read(path('build.json')), build)
  assert.equal(frozen.build, sha(path('build.json')))
  assert.equal(frozen.pilot, sha(path('preflight.json')))
  for (const sub of ['ledger', 'data', 'outputs']) mkdirSync(path(sub), { recursive: true })
  for (const row of frozen.rows) {
    const record = path('ledger/' + row.key + '.json')
    const raw = (side) => path('data/' + row.key + '-' + side + '.json.gz')
    if (existsSync(record)) {
      assert.equal(read(record).manifest, manifest)
      assert([...row.order].every((side) => existsSync(raw(side))))
      continue
    }
    assert(readdirSync(path('ledger')).length < protocol.maxAttempts)
    validate()
    write(record, { manifest, key: row.key, stamp: stamp(), power: power() })
    for (const side of row.order) {
      const { text, ...r } = execute(row, side)
      zip(raw(side), JSON.stringify({ ...r, manifest }))
      if (r.error) {
        console.error('FAILED', row.key, side, r.error)
        continue
      }
      const saved = path('outputs/' + row.id + '.json.gz')
      if (!existsSync(saved)) zip(saved, text)
      if (hash(gunzipSync(readFileSync(saved))) !== r.receipt)
        console.error('output mismatch', row.key, side)
      check(r, frozen.environment)
      const elapsed = r.times.last - r.times.origin - r.offset[row.warm]
      const ns = r.duration.slice(row.warm).reduce((a, b) => a + b, 0)
      console.log(
        row.key,
        row.id,
        row.runtime,
        side,
        'steady',
        (ns / row.ticks / 1e6).toFixed(4),
        'ms/tick',
        Math.round((row.ticks * 1e9) / elapsed),
        'ticks/s',
        r.life.created,
        'created',
        r.life.ended,
        'ended',
        r.after.at,
      )
    }
    const [s, m] = ['S', 'M'].map((side) => unpack(raw(side)))
    if (s.receipt !== m.receipt) console.error('pair mismatch', row.key)
  }
} else throw Error('prepare | measure')
