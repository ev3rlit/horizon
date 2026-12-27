// Independent design check only. No training host, policy, environment or held-out game is run.
// Run from the repository root after preparing the example and packages/hosting-grpc.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import {
  accepts,
  applyDraft,
  autoDraft,
  cards,
  company,
  offer,
} from '../../../examples/spellimals/cards.ts'
import { contracts, passives, skills } from '../../../examples/spellimals/grimoire.ts'
import { next, simulate, start, verdict } from '../../../examples/spellimals/journey.ts'
import { elements, forms } from '../../../examples/spellimals/spell.ts'

const range = (n) => Array.from({ length: n }, (_, i) => i)
const prefix = (key, values) => values.map((v) => key + '.' + v)
const keys = (o) => Object.keys(o).sort()
const unit = [
  'present',
  'health',
  'mana',
  'power',
  'pace',
  'resist',
  'haste',
  'glyphs',
  'parts',
  'wraps',
  'wardRank',
  ...prefix('form', forms),
  ...prefix('element', elements),
  ...prefix('skill', keys(skills)),
  ...prefix('passive', keys(passives)),
  ...prefix('pact', keys(contracts)),
]
const hand = [
  'present',
  'target',
  ...prefix('kind', ['recruit', 'edit', 'stat', 'rule', 'equip']),
  ...prefix('card', [...cards.keys()].sort()),
]
const fields = [
  'round',
  'outcome',
  'ticks',
  'damage.dawn',
  'damage.dusk',
  'barrier.dawn',
  'barrier.dusk',
  'count.dawn',
  'count.dusk',
  'offers.dawn',
  'picks.dawn',
  'offers.dusk',
  'picks.dusk',
  'terminal',
  ...['dawn', 'dusk'].flatMap((side) => range(6).flatMap((i) => prefix('unit.' + side + '.' + i, unit))),
  ...range(6).flatMap((i) => prefix('hand.' + i, hand)),
]
const actions = range(6).flatMap((i) => prefix('h' + i, ['none', ...range(6).map((v) => 'u' + v)]))
const space = { protocol: 1, task: 'spellimals-draft-v1', fields, seats: [{ name: 'dawn', actions }] }
assert.deepEqual([unit.length, hand.length, fields.length, actions.length], [86, 108, 1694, 42])
for (const labels of [fields, actions]) {
  assert.equal(new Set(labels).size, labels.length)
  assert.ok(labels.every((s) => s.length > 0 && s.length <= 128))
}
assert.deepEqual(
  [fields[14], fields[530], fields[1046]],
  ['unit.dawn.0.present', 'unit.dusk.0.present', 'hand.0.present'],
)
assert.deepEqual(
  [0, 1, 8, 41].map((i) => actions[i]),
  ['h0.none', 'h0.u0', 'h1.u0', 'h5.u5'],
)
const fingerprint = createHash('sha256').update(JSON.stringify(space)).digest('hex')
assert.equal(fingerprint, '9c8f56595e97aedaae6b9704d87f57d918307d2291e0d0a2012516875171b1a5')
// In 03, optionally pass the example's own space.json to check its exact order.
if (process.argv[2]) {
  const file = readFileSync(process.argv[2])
  assert.deepEqual(JSON.parse(file.toString('utf8')), space)
  assert.equal(createHash('sha256').update(file).digest('hex'), fingerprint)
}

// Check two new cases on hand four against the original game without a rollout.
for (const first of [8, 0]) {
  let team = company(47341, 'dawn')
  const inputs = []
  for (let round = 1; round <= 4; round++) {
    const hand = offer(47341, round, 'dawn', team)
    const choice =
      first === 0 && round === 1
        ? { rerolls: 0, picks: [{ card: 'recruit' }] }
        : autoDraft(47341, round, 'dawn', team)
    const [pick] = choice.picks
    inputs.push(7 * hand.findIndex((card) => card.id === pick.card) + (pick.target ?? -1) + 1)
    if (round === 4) {
      assert.deepEqual(
        hand.map((c) => c.id),
        ['ice', 'pact-frenzy', 'projectile'],
      )
      assert.equal(accepts(team.units[0], hand[0]), first === 8)
      assert.equal(choice.picks.length, 2)
      const other = [{ card: 'pact-frenzy', target: 0 }, pick]
      assert.doesNotThrow(() => applyDraft(47341, round, 'dawn', team, { rerolls: 0, picks: other }))
    }
    team = applyDraft(47341, round, 'dawn', team, choice)
  }
  assert.deepEqual(inputs, first === 8 ? [8, 2, 0, 1] : [0, 2, 0, 2])
}

// Only play the preparation battle. Verify that a copied initial state is a valid reset input.
const run = start(47341)
const report = simulate(run)
const saved = structuredClone({ run, report })
const copy = structuredClone(saved)
const pick = autoDraft(47341, 1, 'dawn', run.party.dawn)
assert.deepEqual(next(copy.run, copy.report, pick), next(run, report, pick))
copy.run.party.dawn.units[0].stats.health = 0
copy.report.units[0].damage++
assert.deepEqual(saved, { run, report })
assert.notDeepEqual(copy, saved)
assert.deepEqual(verdict(report), { outcome: 'dusk', frame: 1662, damage: [338, 439] })
for (const side of ['dawn', 'dusk']) {
  const team = run.party[side]
  assert.equal(team.units.length, 3)
  assert.equal(offer(47341, 1, side, team).length, 3)
  assert.equal(team.rules.cardPickCount, 1)
}

// Serialize the four-slot Open, Opened and a conservative maximum-width completed batch.
// Use the same protobuf definition, loader and field-name conversion as listenTraining.
const proto = new URL('../../../packages/hosting-grpc/training.proto', import.meta.url)
const require = createRequire(proto)
const grpc = require('@grpc/grpc-js')
const definition = require('@grpc/proto-loader').loadSync(fileURLToPath(proto), {
  defaults: true,
  arrays: true,
  longs: Number,
})
const { OpenSession, StepBatch } =
  grpc.loadPackageDefinition(definition).everlight.training.v1.Environment.service
const slots = ['A', 'B', 'C', 'D']
// Slot allocation is independent of model initialization. No games for these schedules are opened.
for (const [base, perSlot, transitions, stats] of [
  [101000, 4, 64, 68],
  [100000, 128, 2048, 2052],
]) {
  const sequences = slots.map((_, i) => range(perSlot).map((k) => base + 4 * k + i))
  const all = sequences.flat().sort((a, b) => a - b)
  assert.deepEqual(
    all,
    range(transitions / 4).map((n) => base + n),
  )
  assert.equal(new Set(all).size, all.length)
  assert.equal(all.length * 4 + slots.length, stats)
}
const session = 'training-00000000-0000-4000-8000-000000000000'
const maxBytes = 65536
const tokens = slots.map((slot) => ({ slot, generation: 0, episode: 0, decision: 0 }))
const limits = { capacity: 4, history: 16, maxRows: 4 }
const open = OpenSession.requestSerialize({ space, slots, maxBytes })
const opened = OpenSession.responseSerialize({ session, space, tokens, limits, maxBytes })
const max = 0xffffffff
const rows = slots.map((slot) => ({
  token: { slot, generation: max, episode: max, decision: max },
  status: 'terminal',
  point: {
    observation: fields.map(() => 1),
    mask: actions.map(() => true),
    reward: 1,
    ticks: max,
    atUs: Number.MAX_SAFE_INTEGER,
    reason: 'decision',
  },
}))
const batch = StepBatch.responseSerialize({ session, request: max, status: 'completed', rows })
assert.ok([open, opened, batch].every((m) => m.length <= maxBytes))
assert.deepEqual([open.length, opened.length, batch.length], [41151, 41238, 54752])
assert.deepEqual(OpenSession.requestDeserialize(open).space, space)
assert.deepEqual(
  StepBatch.responseDeserialize(batch).rows.map((r) => r.point.observation.length),
  slots.map(() => 1694),
)
console.log({
  fingerprint,
  fields: fields.length,
  actions: actions.length,
  bytes: [open.length, opened.length, batch.length],
})
