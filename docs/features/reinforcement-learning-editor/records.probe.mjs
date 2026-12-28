// Audit an existing smoke run with no model load or new training session.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { verifyRows } from '../../../examples/spellimals/learning/record.ts'
import { resume } from '../../../examples/spellimals/journey.ts'
import { describe } from '../../../examples/spellimals/learning/compare.ts'
import { draft, select } from '../../../examples/spellimals/learning/draft.ts'

const root = process.argv[2]
if (!root) throw Error('Pass the Spellimals run directory')
const bytes = (name) => readFileSync(join(root, name))
const json = (name) => JSON.parse(bytes(name))
const lines = (name) => bytes(name).toString().trimEnd().split('\n').map(JSON.parse)
const hash = (name) => createHash('sha256').update(bytes(name)).digest('hex')
const inputs = json('inputs.json')
const done = json('completed.json')
const report = json('run/train.json')
const original = inputs.id === '065e4840-0190-450b-8940-cafcafb5efac'
assert.equal(done.id, inputs.id)
assert.deepEqual(done.report, report)
assert.equal(inputs.spec_sha256, hash('spec/spec.json'))
assert.equal(inputs.space_sha256, hash('spec/space.json'))
// Only read fixed paths. Never open a path supplied by a manifest.
const files = [
  'pair.ndjson',
  'probes.json',
  'probes.json.ndjson',
  'run/records.ndjson',
  'run/records.ndjson.attempts.ndjson',
  'check-before/evaluation.json',
  'check-after/evaluation.json',
  'comparison/auto.ndjson',
  'run/transitions.json',
  'run/train.json',
  'finals.ndjson',
  'comparison/scores.json',
]
assert.deepEqual(done.files, Object.fromEntries(files.map((f) => [f, hash(f)])))
const rows = lines('run/records.ndjson')
const key = (t) => JSON.stringify([t.slot, t.generation, t.episode, t.decision])
const point = new Map()
const transitions = []
let wrong = 0,
  terminals = 0,
  tails = 0
for (const { session, previous, token, request, event: e, slot, recoveryOf } of rows) {
  assert.equal(session, report.session)
  assert.equal(slot, token.slot)
  assert(!recoveryOf && !point.has(key(token)))
  if (token.decision) {
    const before = point.get(key(previous))
    assert.equal(before.mask[e.action], true)
    const { ticks, atUs, reason, reward, mask } = e.point
    transitions.push({ ...token, request, seed: e.seed, ticks, atUs, reason, reward })
    if (!mask[e.action]) wrong++
    if (!mask.some(Boolean)) terminals++
    if (slot === 'A' && token.generation === 1 && token.decision === 1) {
      const allowed = (m) => m.flatMap((ok, i) => (ok ? [i] : []))
      console.log('A', {
        request,
        seed: e.seed,
        hand: e.hand,
        fields: before.observation.length,
        allowed: allowed(before.mask),
        action: e.action,
        after: allowed(mask),
        ticks,
        atUs,
        reward,
      })
    }
  } else if (e.tailReset) tails++
  point.set(key(token), e.point)
}
const order = (a, b) => a.request - b.request || a.slot.localeCompare(b.slot)
assert.deepEqual(transitions.sort(order), json('run/transitions.json').sort(order))
assert.deepEqual([rows.length, transitions.length, terminals, tails], [84, 64, 16, 4])
console.log('Python matches', transitions.length, { wrong, terminals, tails })
console.log(
  'A until terminal',
  rows
    .filter((r) => r.event.seed === 101000 && !r.event.tailReset)
    .map(({ request, event: e }) => [request, e.action, e.verdict.frame, e.point.ticks, e.point.reward]),
)
console.log(
  'tail',
  rows
    .filter((r) => r.event.tailReset)
    .map((r) => [r.request, r.slot, r.token.generation, r.event.seed]),
)

const probe = json('probes.json')
const scores = json('comparison/scores.json')
const fixed = lines('probes.json.ndjson')[1]
const game = resume({ ...fixed.log, turns: fixed.log.turns.slice(0, 2) })
assert.equal(fixed.seed, 110001)
assert.equal(game.round, 3)
const outcomes = (rows) => rows.filter((r) => r.outcome === 'dawn').length
const auto = lines('comparison/auto.ndjson')
assert.deepEqual(
  auto.map((r) => r.seed),
  [110000, 110001, 110002, 110003],
)
const autoWins = outcomes(auto.map((r) => r.verdict))
assert.equal(autoWins, scores.auto.wins)
console.log('auto wins', autoWins, 'of', auto.length, 'fixed prefix', fixed.actions.slice(0, 2))
const playedInputs = []
const answers = ['before', 'after'].map((stage) => {
  const path = 'run/' + stage + '/'
  assert.equal(hash(path + 'hashes.json'), report[stage])
  assert.equal(
    bytes(path + 'bundle.id')
      .toString()
      .trim(),
    report[stage],
  )
  const names = [
    'space.json',
    'spec.json',
    'model.zip',
    'normalization.json',
    'training.json',
    'probes.json',
  ]
  assert.deepEqual(json(path + 'hashes.json'), Object.fromEntries(names.map((f) => [f, hash(path + f)])))
  const saved = json(path + 'probes.json')
  assert.deepEqual(saved.inputs, probe)
  assert.equal(saved.actions.length, 64)
  saved.actions.forEach((a, i) => assert.equal(probe[i].mask[a], true))
  const evaluation = json('check-' + stage + '/evaluation.json')
  assert.equal(evaluation.bundleId, report[stage])
  assert.deepEqual(
    evaluation,
    scores.policies.find((p) => p.stage === stage),
  )
  const log = lines('check-' + stage + '/records.ndjson')
  assert.deepEqual(
    evaluation.journeys.map((r) => r.seed),
    auto.map((r) => r.seed),
  )
  for (const j of evaluation.journeys) {
    const decisions = log.filter((r) => r.event.seed === j.seed && r.token.decision).map((r) => r.event)
    assert.deepEqual(
      decisions.map((e) => e.action),
      j.actions,
    )
    assert.deepEqual(
      decisions.map((e) => e.point.reward),
      j.reward,
    )
    assert.equal(decisions.at(-1).verdict.outcome, j.outcome)
  }
  const actual = log.find((r) => r.event.seed === fixed.seed && r.token.decision === 2).event.point
  const index = 6
  playedInputs.push({ observation: actual.observation, mask: actual.mask })
  const differences = ['observation', 'mask'].map(
    (field) => actual[field].filter((x, i) => x !== probe[index][field][i]).length,
  )
  if (original) assert.deepEqual(differences, [19, 1])
  console.log(stage, {
    fixed: saved.actions[index],
    label: describe(game, select(draft(game), saved.actions[index])),
    played: evaluation.journeys[1].actions,
    differences,
    wins: outcomes(evaluation.journeys),
  })
  return saved.actions
})
const changed = answers[0].filter((a, i) => a !== answers[1][i]).length
console.log('changed', changed, 'of', probe.length)
if (original) {
  assert.deepEqual(playedInputs[0], playedInputs[1])
  assert.deepEqual([wrong, changed, answers[0][6], answers[1][6]], [35, 40, 15, 16])
}

// Isolate what the existing replay verifier checks. Keep the input directory untouched.
const remove = rows.find((r) => r.slot === 'A' && r.token.generation === 1 && r.token.decision === 1)
const next = rows.find((r) => key(r.previous) === key(remove.token))
assert.equal(next.request, 3)
assert.throws(
  () => verifyRows(rows.filter((r) => r !== remove)),
  (error) =>
    error.code === 'ERR_ASSERTION' &&
    error.message.includes('/A previous') &&
    error.actual.decision === 1 &&
    error.expected.decision === 0,
)
console.log('missing A/1/1 rejected at request', next.request, 'previous')
for (const [label, copy, expected] of [
  ['without A', rows.filter((r) => r.slot !== 'A'), [48, 3, 12]],
  ['without tails', rows.filter((r) => !r.event.tailReset), [64, 0, 16]],
]) {
  const { steps, tails, journeys } = verifyRows(copy)
  assert.deepEqual([steps, tails, journeys.length], expected)
  assert.notEqual(copy.length, rows.length)
  console.log('replay accepted', label, { rows: copy.length, steps, tails, completed: journeys.length })
}
