import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { explore, runStudy, fixedRun, measure, difference } from '../../examples/training/experiment.mjs'
import { replayEvaluation } from '../../examples/training/replay.mjs'
import { entity, game, ref, component, frequency } from '../../packages/engine/src/composition/index.ts'
import { trial, trials } from '../../packages/engine/src/trials/index.ts'
import { compileWorlds } from '../../packages/engine/src/worlds/index.ts'
const spec = JSON.parse(await readFile(new URL('../../examples/training/study.json', import.meta.url)))
const small = { ...spec, seeds: [71], decisions: 7 }
test('one-field studies preserve their source, seat pairs and actual decimal damage', async () => {
  const a = await runStudy(small)
  const b = await runStudy(JSON.parse(JSON.stringify(small)), {
    workers: 2,
    traceFrom: 2,
    traceLimit: 1,
  })
  const full = await runStudy(small, { traceLimit: spec.maxMatches * small.decisions, traceFrom: 2 })
  assert.deepEqual(full.matches, a.matches)
  assert.deepEqual(full.pairs, a.pairs)
  assert.equal(full.omitted, 0)
  assert.deepEqual(b.trace, full.trace.slice(0, 1))
  assert.equal(b.trace.length, 1)
  assert.equal(b.omitted, full.trace.length - 1)
  assert.ok(b.omitted > 0)
  assert.equal(b.failed, 0)
  assert.equal(b.pairs.length, 6)
  assert.deepEqual(b.matches, a.matches)
  assert.deepEqual(b.pairs, a.pairs)
  assert.deepEqual(a.summary, b.summary)
  assert.deepEqual(a.spec, small)
  const decimal = a.matches.find((m) => m.id === 'damage_71_blue')
  const hits = decimal.frames
    .flatMap((f) => f.events)
    .filter((e) => e.source === 'blue' && e.kind === 'hit')
  assert.ok(Math.abs(hits[0].amount - 13.2) < 1e-8)
  assert.equal(
    decimal.metrics.damage,
    hits.reduce((s, e) => s + e.amount, 0),
  )
  for (const m of a.matches) {
    const fixed = await fixedRun({ kind: 'arena', config: m.init.config, inputs: m.inputs })
    assert.equal(difference(m.frames, fixed.frames), null)
  }
  await assert.rejects(runStudy({ ...small, maxMatches: 1 }), /capacity/)
  await assert.rejects(runStudy({ ...small, candidates: [{ field: 'speed', value: 3 }] }), /unchanged/)
  await assert.rejects(runStudy({ ...small, candidates: [{ field: 'damage', value: 2, speed: 1 }] }))
})
test('a changed cooldown rejects the first illegal fixed input, separate from policy evaluation', async () => {
  const spec = {
    ...small,
    rules: { ...small.rules, cooldownTicks: 0 },
    candidates: [{ field: 'cooldownTicks', value: 60 }],
  }
  const report = await runStudy(spec)
  assert.deepEqual(
    report.pairs.map((p) => p.fixed.refused.decision),
    [2, 2],
  )
  assert.equal(report.pairs[0].fixed.refused.code, 'simulation.mask')
  assert.equal(report.pairs[0].firstState.decision, 1)
  assert.equal(report.failed, 0)
})
test('rescore an immutable record without simulation and verify each gRPC decision independently', async () => {
  const { frames } = await fixedRun({
    kind: 'arena',
    config: { seed: 71, limit: 12, arena: { damage: 100 } },
    inputs: [{ blue: 1, red: 0 }],
  })
  const saved = structuredClone(frames)
  const totals = measure(frames, 'blue', 2)
  assert.ok(Math.abs(totals.rescored - totals.original - 1) < 1e-9)
  assert.deepEqual(frames, saved)
  const game = {
    seed: 71,
    session: 'test',
    reason: 'limit',
    trace: [{ actions: [0, 0], request: 42, decision: 1, atUs: 100000, ticks: 12, blueReward: -0.001 }],
  }
  const replay = () => replayEvaluation({ games: [game] }, 12)
  assert.equal(replay().trace[0].frame.reason, 'limit')
  const shared = (slot, rewards = [-0.001, -0.001]) =>
    replayEvaluation({ games: [game, { ...game, slot, rewards }] }, 12)
  assert.deepEqual(
    shared('B').trace.map((row) => row.slot),
    ['A', 'B'],
  )
  assert.throws(() => shared('A'), /duplicate/)
  assert.throws(() => shared('B', [-0.001, 0]), /rewards/)
  assert.throws(() => shared(null), /identity/)
  game.trace[0].blueReward += 1
  assert.throws(replay, /divergence/)
})
test('the 37th attack can be replaced in isolation and the new map is applied only on reset', () => {
  const result = explore()
  assert.equal(result.deliveries, 1)
  assert.equal(result.input.tick, 433)
  assert.equal(result.state.tick, 433)
  assert.equal(result.input.decision, 37)
  assert.equal(result.state.decision, 37)
  assert.equal(result.fixed.first.decision, 37)
  assert.equal(result.fixed.first.tick, 433)
  assert.equal(result.policy.decisions, 10)
  assert.equal(result.fixed.refused, null)
  assert.equal(result.fixed.decisions, 10)
  assert.equal(result.policy.firstFollowup, null)
  assert.deepEqual(result.fixed.final, result.dash)
  assert.equal(result.committed.token.decision, 37)
  assert.equal(result.curriculum.before.settings.obstacles.length, 2)
  assert.equal(result.curriculum.after.settings.obstacles.length, 4)
  assert.equal(result.totals.length, 3)
})
test('only compatible recordings use Trials or WorldSnapshot replay', async () => {
  const gameIR = game(entity('Pilot', component('hp', 100)))
  const source = trials(gameIR, ref('Pilot', 'hp'), trial('intro', { step: frequency(60), through: 1 }))
  assert.equal((await fixedRun({ kind: 'trials', source })).ok, true)
  const plan = compileWorlds({ version: 1, definitions: [{ id: 'battle', game: gameIR }] })
  const worlds = plan.create()
  try {
    const h = worlds.instantiate('battle', 'main', 71)
    worlds.start(h)
    worlds.advance(0)
    const job = {
      kind: 'worlds',
      plan,
      snapshot: worlds.snapshot(h),
      runs: [{ id: 'first', replay: { steps: 1, inputs: [] } }],
    }
    assert.equal((await fixedRun(job)).results.length, 1)
    await assert.rejects(fixedRun({ ...job, snapshot: { space: 'arena-v1' } }))
  } finally {
    worlds.close()
  }
})
