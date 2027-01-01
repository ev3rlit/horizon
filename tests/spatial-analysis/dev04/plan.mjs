import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { cpus, release } from 'node:os'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { pilot, hash, initial, manifest } from './surface.mjs'
import { request, rules, lags } from './observe.mjs'
export const root = 'docs/features/spatial-analysis/evidence-04'
export const scratch = 'artifacts/spatial-dev04'
export const read = (p) => JSON.parse(readFileSync(p, 'utf8'))
export const json = (p, x) =>
  writeFileSync(p, JSON.stringify(x, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
export const events = () =>
  readFileSync(join(root, 'ledger.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((x) => JSON.parse(x))
export const record = (run, event, data = {}) =>
  appendFileSync(
    join(root, 'ledger.jsonl'),
    JSON.stringify({ run, event, utc: new Date().toISOString(), ...data }) + '\n',
    { flush: true },
  )
export function order(assets) {
  let state = pilot.orderSeed
  const series = assets.flatMap(([group, id, revision, primary, independent]) =>
    ['A', 'B', 'C'].map((arm) => ({ group, id, revision, arm, primary, independent })),
  )
  for (let i = series.length - 1; i > 0; i--) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    const j = Math.floor((state / 2 ** 32) * (i + 1))
    ;[series[i], series[j]] = [series[j], series[i]]
  }
  return series.map((r, i) => ({
    run: 'd' + String(i + 1).padStart(2, '0'),
    ...r,
    round: '04A',
    repeat: 1,
  }))
}
export function files() {
  return Object.fromEntries(
    ['plan', 'session', 'surface', 'observe', 'rig'].map((n) => [
      n,
      hash(readFileSync(new URL(n + '.mjs', import.meta.url))),
    ]),
  )
}
export function init() {
  assert.equal(process.version, 'v24.18.0')
  assert.equal(
    execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    'd39dee90b629839f5bafe2169dfc789939db92e4',
  )
  assert.equal(existsSync(join(root, 'ledger.jsonl')), false)
  mkdirSync(root, { recursive: true })
  mkdirSync(scratch, { recursive: true, mode: 0o700 })
  const plan = {
    schema: 'spatial-development',
    version: 1,
    scope: 'development only',
    head: 'd39dee90b629839f5bafe2169dfc789939db92e4',
    manifest,
    initial,
    files: files(),
    created: new Date().toISOString(),
    system: {
      node: process.version,
      os: process.platform,
      kernel: release(),
      arch: process.arch,
      cpu: cpus()[0]?.model,
      lock: hash(readFileSync('package-lock.json')),
    },
    actors: '18 fresh Codex sessions, fork_turns=none, same default model and effort, no external API',
    charges: null,
    size: 128,
    units: 'm',
    datum: 'neutral',
    normalY: 'up',
    colors: 'linear',
    boundary: 'valid',
    grid: 'cell centers',
    authorSeed: 7,
    proposal: 401,
    evaluation: 101,
    orderSeed: 917,
    order: 'assets in pilot order x ABC, descending Fisher-Yates, uint32 LCG 1664525 + 1013904223',
    protocol:
      'Each candidate includes a proposal bake, sealed evaluation bake and independent replay. Only the selected score counts. No post-selection tuning.',
    views:
      'one board = 2 rows x 3 shots (plane diffuse, plane directional, sphere studio). A per candidate, B never, C only on freeze.',
    allowed: [
      'primary signal and residual',
      'mean and SD of linear RGB',
      'mean roughness',
      'mean height gradient',
      'high-low luminance contrast',
      'peak distances for repetition only',
    ],
    rules,
    lags,
    request,
    threshold: {
      minMaterials: 3,
      relative: 0.05,
      epsilon: '2e-6 + 1e-5 * (E0+E1), strict gain above epsilon',
    },
    limits: { runs: 24, tries: 96, perRun: 4, rounds: 2 },
    opening: { runs: 0, tries: 0, charges: null },
    shared: pilot.limits,
    runs: order(pilot.assets),
  }
  json(join(root, 'plan.json'), plan)
  writeFileSync(join(root, 'ledger.jsonl'), '', { flag: 'wx' })
  record(null, 'registered', { sha256: hash(readFileSync(join(root, 'plan.json'))) })
  console.log(plan.runs.map((r) => [r.run, r.group, r.arm]))
}
export function issue(ids) {
  const plan = read(join(root, 'plan.json'))
  assert.deepEqual(files(), plan.files)
  for (const id of ids) {
    const logs = events()
    const started = logs.filter((r) => r.event === 'start')
    const row = plan.runs[started.length]
    assert.equal(id, row?.run)
    assert.ok(started.length < plan.limits.runs)
    const key = randomBytes(12).toString('hex')
    const dir = join(scratch, key)
    mkdirSync(dir, { mode: 0o700 })
    json(join(dir, 'actor.json'), row)
    record(id, 'start', { ...row, scope: 'development', actor: hash(key) })
    console.log(id, key)
  }
}
