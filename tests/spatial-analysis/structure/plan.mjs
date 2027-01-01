import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { appendFileSync, readFileSync, mkdirSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { pilot, hash, manifest, initial } from '../dev04/surface.mjs'
import {
  root as parent,
  read,
  json,
  order,
  events as previous,
  files as priorFiles,
} from '../dev04/plan.mjs'
import { survey, limits } from '../../../scripts/composable-learning/structure.mjs'
import { discover } from '../../../scripts/composable-learning/material.mjs'
import { guide, guideIR } from './protocol.mjs'
export { json, read, parent }
export const root = 'docs/features/spatial-analysis/evidence-structure'
export const scratch = 'artifacts/spatial-structure'
export const ledger = join(root, 'ledger.jsonl')
const path = join(root, 'plan.json')
export const events = () =>
  readFileSync(ledger, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((s) => JSON.parse(s))
export const record = (run, event, data = {}) =>
  appendFileSync(ledger, JSON.stringify({ run, event, utc: new Date().toISOString(), ...data }) + '\n', {
    flush: true,
  })
export const sha = (p) => hash(readFileSync(p))
export function files() {
  return Object.fromEntries(
    [
      'package-lock.json',
      'tests/spatial-analysis/reference.mjs',
      ...['orientation', 'moments'].map((k) => 'packages/engine/src/observation/math/' + k + '.ts'),
      ...['index', 'profile', 'execute', 'records'].map(
        (k) => 'packages/engine/src/observation/analysis/' + k + '.ts',
      ),
      ...['structure', 'material'].map((k) => 'scripts/composable-learning/' + k + '.mjs'),
      ...['plan', 'session', 'protocol', 'score'].map(
        (k) => 'tests/spatial-analysis/structure/' + k + '.mjs',
      ),
    ].map((p) => [p, sha(p)]),
  )
}
export function inherit() {
  const done = read(parent + '/verdict.json')
  assert.equal(done.status, 'complete')
  assert.equal(sha(parent + '/ledger.jsonl'), done.ledgerSHA)
  assert.equal(sha(parent + '/summary.json'), done.tableSHA)
  assert.deepEqual(read(parent + '/plan.json').files, priorFiles())
  const runs = previous().filter((e) => e.event === 'start').length
  const candidates = previous().filter((e) => e.event === 'reserve').length
  assert.deepEqual([runs, candidates], [18, 72])
  assert.deepEqual(done.measured, { runs, candidates, tokens: null, charges: null })
  return { ledgerSHA: done.ledgerSHA, tableSHA: done.tableSHA, ...done.measured }
}
export function plan() {
  const p = read(path)
  assert.equal(events()[0].sha256, sha(path))
  assert.deepEqual(p.opening, inherit())
  assert.deepEqual(p.files, files())
  return p
}
export const runs = () =>
  order(pilot.assets)
    .filter((r) => r.arm === 'B')
    .map(({ id, revision, run, primary, independent }, i) => ({
      run: 's0' + (i + 1),
      id,
      revision,
      parentRun: run,
      primary,
      independent,
    }))
function init() {
  assert.ok(!existsSync(ledger) && !existsSync(path))
  const p = {
    schema: 'structure-observation-pilot',
    version: 1,
    created: new Date().toISOString(),
    scope:
      'New user-requested structure-first authoring check after closed 04A. Development only. No 04B, formal comparison or final validation.',
    base: 'd39dee90',
    node: process.version,
    files: files(),
    opening: inherit(),
    manifest,
    initial,
    limits: { runs: 24, candidates: 96, perRun: 4 },
    shared: pilot.limits,
    order:
      '04A B order only; independent new sessions. No previous selections or material labels provided.',
    runs: runs(),
    proposal: 401,
    evaluation: 101,
    size: 128,
    normalY: 'up',
    datum: 'neutral',
    colors: 'linear',
    boundary: 'valid',
    actors:
      'Fresh Codex participant per run, fork_turns=none, same default model and effort, no paid API',
    procedure:
      'Neutral, hypothesis and alternative, 1-2 structure graphs. A pass locks relief before appearance. One finish or explicit rejection, no retries after close. Validation without rendering costs no candidate. Reservation includes both seeds, hidden review and independent replay.',
    thresholds: limits,
    guide,
    guideIR,
    requestSHA: hash(JSON.stringify(survey)),
    paletteSHA: hash(JSON.stringify(Object.keys(discover()).map(discover))),
    criteria:
      'Six complete records. Record the gate on 101 separately from 401. Test for a kept 101 pass on the two ordered references (Wood, Brick) and at least one irregular reference. Require the accepted IR to replay. No claim of visual equivalence.',
    blind:
      '101 and all previous scores withheld. Report a separate half-span derivative cosine check, original primary, secondary and angle TV even on regressions. Do not reselect or refit.',
  }
  assert.equal(process.version, 'v24.18.0')
  assert.ok(
    p.runs.length + p.opening.runs <= p.limits.runs &&
      p.runs.length * 4 + p.opening.candidates <= p.limits.candidates,
  )
  mkdirSync(root, { recursive: true })
  mkdirSync(scratch, { recursive: true })
  json(path, p)
  json(join(root, 'profile.json'), survey)
  writeFileSync(ledger, '', { flag: 'wx' })
  record(null, 'registered', { sha256: sha(path), parent: p.opening.ledgerSHA })
}
function issue(ids) {
  const p = plan()
  for (const id of ids) {
    const starts = events().filter((e) => e.event === 'start')
    const row = p.runs[starts.length]
    assert.equal(id, row?.run)
    assert.ok(p.opening.runs + starts.length < p.limits.runs)
    const key = randomBytes(12).toString('hex')
    const dir = join(scratch, key)
    mkdirSync(dir, { mode: 0o700 })
    json(join(dir, 'actor.json'), row)
    record(id, 'start', { ...row, actor: hash(key) })
    console.log(id, key)
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === 'register') init()
  else if (process.argv[2] === 'issue') issue(process.argv.slice(3))
  else console.log(events().map(({ run, event, seq }) => [run, event, seq]))
}
