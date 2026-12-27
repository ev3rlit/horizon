// Check a complete set before computing a comparison. Rows stay paired by seed.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { autoDraft } from '../cards'
import { start, next, simulate, verdict } from '../journey'
import { draft } from './draft'
import { manifest } from './spec'
import { reward } from './task'
import { verifyRows } from './record'
import type { RecordRow } from './host'

const journey = z.strictObject({
  seed: z.uint32(),
  slot: z.enum(['A', 'B', 'C', 'D']),
  episode: z.int().positive(),
  actions: z.array(z.int().min(0).max(41)).length(4),
  reward: z.array(z.number()).length(4),
  outcome: z.enum(['dawn', 'dusk', 'draw']),
})
const policy = z.strictObject({
  task: z.string(),
  specSha256: z.string(),
  purpose: z.enum(['check', 'final']),
  bundleId: z.string().regex(/^[a-f0-9]{64}$/),
  stage: z.enum(['before', 'after']),
  modelSeed: z.int(),
  journeys: z.array(journey),
})
type Row = z.infer<typeof journey>
type Policy = z.infer<typeof policy>
function checked(rows: Row[], seeds: number[]) {
  assert.equal(rows.length, seeds.length, 'Missing or extra games')
  const bySeed = new Map(rows.map((r) => [r.seed, journey.parse(r)]))
  return seeds.map((seed, i) => {
    const row = bySeed.get(seed)
    assert.ok(row, 'Duplicate or missing seed ' + seed)
    assert.equal(row.slot, 'ABCD'[i % 4])
    assert.equal(row.episode, 1 + Math.floor(i / 4))
    assert.equal(row.reward[3], reward(5, row.outcome))
    assert.ok(row.reward.slice(0, 3).every((x) => [-0.1, 0, 0.1].includes(x)))
    return row
  })
}
const win = (row: Row) => row.outcome === 'dawn'
function stats(rows: Row[]) {
  const wins = rows.filter(win).length
  return {
    wins,
    played: rows.length,
    rate: wins / rows.length,
    draws: rows.filter((r) => r.outcome === 'draw').length,
    meanReward:
      rows.flatMap((r) => r.reward).reduce((v, n) => v + Math.round(n * 10), 0) / (10 * rows.length),
  }
}
function pairs(after: Row[], base: Row[]) {
  const gained: number[] = [],
    lost: number[] = []
  const details = after.map((a, i) => {
    const b = base[i]
    if (win(a) !== win(b)) (win(a) ? gained : lost).push(a.seed)
    const changed = a.actions.findIndex((v, k) => v !== b.actions[k])
    return {
      seed: a.seed,
      first: changed < 0 ? null : changed + 1,
      baseline: b.outcome,
      after: a.outcome,
      rounds: a.reward,
    }
  })
  const delta = gained.length - lost.length
  assert.equal(delta, stats(after).wins - stats(base).wins)
  return { delta, gained, lost, details }
}
export function compareScores(original: Row[], inputs: Policy[], seeds: number[], models: number[]) {
  assert.ok(seeds.length && new Set(seeds).size === seeds.length)
  assert.equal(inputs.length, models.length * 2)
  assert.equal(new Set(inputs.map((r) => r.bundleId)).size, inputs.length, 'Repeated policy')
  const auto = checked(original, seeds)
  const comparisons = models.map((modelSeed) => {
    function lookup(stage: Policy['stage']) {
      const matches = inputs.filter((p) => p.modelSeed === modelSeed && p.stage === stage)
      assert.equal(matches.length, 1, 'Missing or repeated policy stage')
      return checked(matches[0].journeys, seeds)
    }
    const before = lookup('before'),
      after = lookup('after')
    const vsAuto = pairs(after, auto),
      vsBefore = pairs(after, before)
    return {
      modelSeed,
      before: stats(before),
      after: stats(after),
      vsAuto,
      vsBefore,
      qualified: vsAuto.delta >= 4 && vsBefore.delta >= 4,
    }
  })
  return { auto: stats(auto), comparisons, qualified: comparisons.filter((r) => r.qualified).length }
}

function original(seed: number, i: number) {
  let game = start(seed),
    report = simulate(game)
  const actions: number[] = [],
    scores: number[] = []
  while (game.round < 5) {
    const choice = autoDraft(seed, game.round, 'dawn', game.party.dawn)
    actions.push(draft(game).auto)
    game = next(game, report, choice)
    report = simulate(game)
    scores.push(reward(game.round, report.outcome))
  }
  const row = journey.parse({
    slot: 'ABCD'[i % 4],
    episode: 1 + Math.floor(i / 4),
    seed,
    actions,
    reward: scores,
    outcome: report.outcome,
  })
  return { row, record: { seed, ...game, actions, verdict: verdict(report) } }
}
function load(dir: string, purpose: Policy['purpose'], seeds: number[]) {
  const p = policy.parse(JSON.parse(readFileSync(join(dir, 'evaluation.json'), 'utf8')))
  const spec = manifest()
  assert.deepEqual([p.purpose, p.task, p.specSha256], [purpose, spec.task, spec.spec_sha256])
  const rows: RecordRow[] = readFileSync(join(dir, 'records.ndjson'), 'utf8')
    .trim()
    .split('\n')
    .map((r) => JSON.parse(r))
  assert.equal(rows.length, 5 * seeds.length)
  assert.equal(new Set(rows.map((r) => r.session)).size, 1)
  assert.equal(verifyRows(rows).tails, 0)
  for (const j of checked(p.journeys, seeds)) {
    const steps = rows.filter(
      (r) => r.slot === j.slot && r.token.episode === j.episode && r.token.decision,
    )
    assert.deepEqual(
      steps.map((r) => r.event.seed),
      Array(4).fill(j.seed),
    )
    assert.deepEqual(
      steps.map((r) => r.event.action),
      j.actions,
    )
    assert.deepEqual(
      steps.map((r) => r.event.point.reward),
      j.reward,
    )
    assert.equal(steps[3].event.verdict.outcome, j.outcome)
  }
  return p
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [purpose, out, ...dirs] = process.argv.slice(2)
  if (!['check', 'final'].includes(purpose) || !out || dirs.length !== (purpose === 'final' ? 6 : 2))
    throw Error('evaluate.ts check|final NEW_DIRECTORY BEFORE AFTER [...]')
  const final = purpose === 'final'
  const seeds = Array.from({ length: final ? 64 : 4 }, (_, i) => (final ? 200000 : 110000) + i)
  const models = final ? [71, 72, 73] : [71]
  const policies = dirs.map((dir) => load(dir, final ? 'final' : 'check', seeds))
  const games = seeds.map(original)
  const results = compareScores(
    games.map((g) => g.row),
    policies,
    seeds,
    models,
  )
  const decision = final ? (results.qualified >= 2 ? 'candidate' : 'keep-auto') : 'rehearsal'
  mkdirSync(out)
  writeFileSync(join(out, 'auto.ndjson'), games.map((g) => JSON.stringify(g.record) + '\n').join(''))
  writeFileSync(
    join(out, 'scores.json'),
    JSON.stringify({ purpose, decision, ...manifest(), policies, ...results }, null, 2),
  )
  console.log({
    purpose,
    decision,
    journeys: seeds.length * (policies.length + 1),
    auto: results.auto,
    models: results.comparisons.map((r) => ({
      modelSeed: r.modelSeed,
      before: r.before.wins,
      after: r.after.wins,
    })),
  })
}
