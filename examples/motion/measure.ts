/** Run from the root with node --import tsx examples/motion/measure.ts baseline | candidate1 | candidate2 | report */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpus, release } from 'node:os'
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { buildSync } from 'esbuild'
import { workload, inputs, hz, seed, type Scenario } from './performance-inputs.js'
import { cpuDecision, cpuSummary, quantile, variants, type Variant } from './performance.js'

const dir = 'artifacts/motion-04/cpu'
const sha = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')
const entry = 'examples/motion/performance-inputs.ts'
const read = (path: string) => readFileSync(path, 'utf8')
const save = (path: string, data: unknown) =>
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
const cases = Object.keys(inputs) as Scenario[]
const rounds = [1, 2, 3]
const warm = 120,
  count = 1200
const key = (v: Variant, r: number, c: Scenario) => dir + '/' + v + '-' + r + '-' + c
const scenarios = variants.flatMap((v) =>
  rounds.flatMap((r) => cases.map((c) => ({ v, r, c, path: key(v, r, c) }))),
)
type Sample = { tick: number; ms: number; digest: string; error: number }
function raw(path: string): Sample[] {
  return read(path + '.jsonl')
    .trim()
    .split('\n')
    .map((row) => JSON.parse(row) as Sample)
}
function summary(v: Variant) {
  const digests: string[] = [],
    peaks: number[] = []
  const p95s = rounds.map((r) =>
    cases.map((c, i) => {
      const path = key(v, r, c),
        done = JSON.parse(read(path + '.done.json'))
      const data = raw(path)
      const digest = sha(data.map((s) => s.digest).join('\n'))
      if (
        done.sha256 !== sha(read(path + '.jsonl')) ||
        data.length !== warm + count ||
        data.some(
          (s, t) =>
            s.tick !== t || !(s.error >= 0 && s.error <= 0.0001) || !/^[0-9a-f]{64}$/.test(s.digest),
        )
      )
        throw Error(path)
      if (r > 1 && digests[i] !== digest) throw Error('unstable ' + path)
      digests[i] = digest
      peaks[i] = Math.max(peaks[i] ?? 0, ...data.map((d) => d.error))
      return quantile(
        data.slice(warm).map((x) => x.ms),
        count,
        1140,
      )
    }),
  )
  return { ...cpuSummary(p95s), digests, peaks }
}
function report() {
  const charged = scenarios.filter((s) => existsSync(s.path + '.start.json'))
  const complete = charged.filter((s) => existsSync(s.path + '.done.json'))
  const stages = variants.filter((v) => complete.filter((s) => s.v === v).length === 9)
  const measurements = stages.map((stage, i) => {
    const result = summary(stage)
    if (!i) return { stage, result }
    const base = summary('baseline')
    if (base.digests.some((d, i) => d !== result.digests[i])) throw Error('output mismatch')
    return { stage, result, decision: cpuDecision(base, result) }
  })
  return { used: charged.length, complete: complete.length, limit: 27, measurements }
}
function environment() {
  const pm = (opt: string) => execFileSync('pmset', ['-g', opt], { encoding: 'utf8' })
  const supply = pm('batt').split('\n')[0]
  if (!supply.includes('AC Power')) throw Error('AC required')
  return {
    node: process.version,
    v8: process.versions.v8,
    os: release(),
    cpu: cpus()[0].model,
    supply,
    power: pm('custom')
      .split('\n')
      .filter((s) => s.includes('powermode')),
    seed,
    hz,
    warm,
    count,
    inputs,
    workload: sha(read(entry)),
    runner: sha(read('examples/motion/measure.ts')),
    rules: sha(read('examples/motion/performance.ts')),
  }
}
function source() {
  const built = buildSync({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    metafile: true,
    tsconfig: 'tsconfig.json',
  })
  return Object.fromEntries(
    Object.keys(built.metafile.inputs)
      .sort()
      .map((k) => [k, sha(readFileSync(k))]),
  )
}
function check(path: string, current: unknown) {
  if (JSON.stringify(JSON.parse(read(path))) !== JSON.stringify(current)) throw Error('changed ' + path)
}
function run(v: Variant) {
  mkdirSync(dir, { recursive: true })
  const files = source(),
    env = environment()
  const old = report()
  if (old.used !== old.complete || old.measurements.some((m) => m.decision?.pass)) throw Error('stopped')
  if (v !== 'baseline') check(dir + '/machine.json', env)
  else if (!existsSync(dir + '/machine.json')) save(dir + '/machine.json', env)
  else check(dir + '/machine.json', env)
  if (scenarios[old.used]?.v !== v) throw Error('budget or order')
  const index = dir + '/' + v + '.files.json'
  if (!existsSync(index)) save(index, files)
  else check(index, files)
  for (const { path } of scenarios.slice(old.used).filter((s) => s.v === v)) {
    execFileSync(process.execPath, ['--import', 'tsx', process.argv[1], v, path], { stdio: 'inherit' })
  }
  const result = report()
  save(dir + '/' + v + '.summary.json', result)
  console.log(JSON.stringify(result))
}
function measure(v: Variant, path: string) {
  const old = report()
  if (old.used !== old.complete || old.measurements.some((m) => m.decision?.pass)) throw Error('stopped')
  const next = scenarios[old.used]
  if (next?.v !== v || next.path !== path) throw Error('budget or order')
  check(dir + '/' + v + '.files.json', source())
  const env = environment()
  check(dir + '/machine.json', env)
  const reference = path === key('baseline', 1, next.c) ? undefined : raw(key('baseline', 1, next.c))
  save(path + '.start.json', { ...next, now: new Date(), pid: process.pid, env })
  const work = workload(next.c)
  // Round 1 remains continuous. In rounds 2 and 3 restore a detached checkpoint before tick 720.
  for (let tick = 0; tick < warm + count; tick++) {
    if (tick === warm + count / 2 && next.r !== 1) work.restore()
    const start = performance.now()
    work.tick(tick)
    const ms = performance.now() - start
    const sample = { tick, ms, ...work.audit(tick) }
    appendFileSync(path + '.jsonl', JSON.stringify(sample) + '\n')
    if (reference && sample.digest !== reference[tick]?.digest) throw Error('output ' + [path, tick])
    if (tick % 240 === 119) console.log(path, tick, 'ok')
  }
  check(dir + '/machine.json', environment())
  check(dir + '/' + v + '.files.json', source())
  const p95 = quantile(
    raw(path)
      .slice(warm)
      .map((d) => d.ms),
    count,
    1140,
  )
  save(path + '.done.json', { now: new Date(), p95, sha256: sha(read(path + '.jsonl')) })
  console.log(path, { p95 })
}
const requested = process.argv[2] as Variant | 'report'
if (requested === 'report') console.log(JSON.stringify(report(), null, 2))
else if (!variants.includes(requested)) throw Error('stage')
else if (process.argv[3]) measure(requested, process.argv[3])
else run(requested)
