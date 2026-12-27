// Run as ESM stdin from examples/spellimals. The bare import must resolve to the installed package.
import assert from 'node:assert/strict'
import { trainingSessions } from 'everlight-engine/hosting'
import { accepts, applyDraft, autoDraft, offer, requiresTarget } from './cards.ts'
import { next, replay, resume, simulate, start, verdict } from './journey.ts'
import { session } from './session.ts'

const seed = 47341
const first = start(seed)
const original = structuredClone(first)
const report = simulate(first)
assert.deepEqual(verdict(report), { outcome: 'dusk', frame: 1662, damage: [338, 439] })
const hand = offer(seed, 1, 'dawn', first.party.dawn).map((c) => c.id)
assert.deepEqual(hand, ['recruit', 'split', 'pact-grand'])

// Check both fixed hands against the game's own validator and target predicate.
function oneCardMask(j) {
  const team = j.party.dawn
  assert.equal(team.rules.cardPickCount, 1)
  const cards = offer(seed, j.round, 'dawn', team)
  return Array.from({ length: 42 }, (_, i) => {
    const card = cards[Math.floor(i / 7)]
    const unit = team.units[(i % 7) - 1]
    const legal =
      !!card &&
      (i % 7 === 0 ? !requiresTarget(card) : requiresTarget(card) && !!unit && accepts(unit, card))
    const pick = { card: card?.id ?? 'absent' }
    if (i % 7) pick.target = (i % 7) - 1
    const attempt = () => applyDraft(seed, j.round, 'dawn', team, { rerolls: 0, picks: [pick] })
    if (legal) attempt()
    else assert.throws(attempt, i === 1 && j.round === 1 ? /Invalid card/ : /Invalid (card|target)/)
    return legal
  })
}
const firstMask = oneCardMask(first)
const allowed = firstMask.flatMap((v, i) => (v ? [i] : []))
assert.deepEqual(allowed, [0, 8, 9, 10, 15, 16, 17])
assert.deepEqual(first, original)
console.log({ hand, allowed, rejected: 42 - allowed.length })
let recorded

for (const action of [8, 0]) {
  let j = first
  let result = report
  const rounds = []
  for (let r = 1; r <= 4; r++) {
    const choice =
      r === 1 && action === 0
        ? { rerolls: 0, picks: [{ card: 'recruit' }] }
        : autoDraft(seed, r, 'dawn', j.party.dawn)
    if (r === 1 && action === 8) assert.deepEqual(choice.picks, [{ card: 'split', target: 0 }])
    if (r === 3) assert.deepEqual(choice.picks, [{ card: 'pick' }])
    if (r === 4) {
      assert.deepEqual(choice.picks, [
        { card: 'ice', target: action === 8 ? 0 : 1 },
        { card: 'pact-frenzy', target: action === 8 ? 2 : 3 },
      ])
      assert.throws(
        () => next(j, result, { ...choice, picks: choice.picks.slice(0, 1) }),
        /Wrong pick count/,
      )
    }
    const direct = next(j, result, choice)
    const ui = session(j, true)
    try {
      while (ui.tick()) {
        /* play to the reward screen */
      }
      ui.draft()
      for (const pick of choice.picks) {
        assert.ok(ui.choose(pick.card))
        if (pick.target !== undefined) assert.ok(ui.target(pick.target))
      }
      assert.ok(ui.complete())
      assert.deepEqual(ui.advance(), direct)
    } finally {
      ui.fight.dispose()
    }
    j = direct
    result = simulate(j)
    if (r === 1 && action === 8) {
      // One recorded second hand only. Never advance a game from a TrainingLease here.
      const team = j.party.dawn
      const cards = offer(seed, 2, 'dawn', team)
      assert.deepEqual(
        cards.map((c) => c.id),
        ['skill-dome', 'recruit', 'drain'],
      )
      const mask = oneCardMask(j)
      recorded = {
        observation: [j.round, team.units.length],
        mask,
        reward: -0.1,
        ticks: result.frame,
        atUs: 23550000,
        reason: 'decision',
      }
    }
    rounds.push(verdict(result))
  }
  const log = JSON.parse(JSON.stringify(j.log))
  assert.equal(log.turns.length, 4)
  const restored = replay(log)
  assert.equal(restored.round, 5)
  assert.deepEqual(restored, j)
  const boss = verdict(simulate(restored))
  assert.deepEqual(boss, rounds[3])
  assert.deepEqual(boss.damage, action === 8 ? [385, 341] : [236, 753])
  const damaged = structuredClone(log)
  damaged.turns[3].damage[0]++
  assert.deepEqual(resume(damaged).party, j.party)
  assert.throws(() => replay(damaged), /Replay diverged at round 4/)
  const changedBoss = structuredClone(rounds[3])
  changedBoss.damage[0]++
  assert.notDeepEqual(boss, changedBoss)

  // Score only the four stored post-choice verdicts. No game calls during rescoring.
  const frames = rounds.map((v) => v.frame)
  const times = frames.map((_, i) =>
    Math.round((frames.slice(0, i + 1).reduce((a, b) => a + b) * 1e6) / 60),
  )
  const signs = rounds.map((v) => ({ dawn: 1, draw: 0, dusk: -1 })[v.outcome])
  const scores = [signs[3] + (signs[0] + signs[1] + signs[2]) / 10, signs[3]]
  assert.deepEqual(frames, action === 8 ? [1413, 1778, 1953, 1754] : [1126, 2100, 2100, 2100])
  assert.deepEqual(signs, action === 8 ? [-1, 1, 1, -1] : [1, 1, 1, -1])
  assert.deepEqual(scores, action === 8 ? [-0.9, -1] : [-0.7, -1])
  assert.equal(times[3], action === 8 ? 114966667 : 123766667)
  assert.deepEqual(first, original)
  console.log(
    JSON.stringify({ action, picks: log.turns.map((t) => t.choice.picks), rounds, times, scores }),
  )
}

let last = start(102)
for (const action of [14, 0, 14, 0]) {
  const team = last.party.dawn
  assert.equal(team.units.length, last.round + 2)
  assert.equal(offer(102, last.round, 'dawn', team).findIndex((c) => c.id === 'recruit') * 7, action)
  last = next(last, simulate(last), { rerolls: 0, picks: [{ card: 'recruit' }] })
}
assert.equal(last.party.dawn.units.length, 7)
assert.deepEqual(verdict(simulate(last)), { outcome: 'dawn', frame: 636, damage: [492, 365] })
console.log({ seed: 102, finalCount: last.party.dawn.units.length })

// Diagnostic fixtures only. No gameplay driver, learner or new engine interface.
const space = {
  protocol: 1,
  task: 'spellimals-draft-v1',
  fields: ['round', 'partySize'],
  seats: [{ name: 'dawn', actions: Array.from({ length: 42 }, (_, i) => 'a' + i) }],
}
const initial = {
  observation: [first.round, first.party.dawn.units.length],
  mask: firstMask,
  reward: 0,
  ticks: 0,
  atUs: 0,
  reason: 'initial',
}
const take = (result) => {
  assert.equal(result.ok, true, JSON.stringify(result.error))
  return result.value
}
for (const [label, point] of Object.entries({
  raw: report,
  preparationTicks: { ...initial, ticks: report.frame },
  shortMask: { ...initial, mask: initial.mask.slice(1) },
  shortObservation: { ...initial, observation: [1] },
  valid: initial,
})) {
  let calls = 0,
    closed = 0
  const registry = take(
    trainingSessions(space, { capacity: 1, history: 4, maxRows: 1 }, () => ({
      reset: () => point,
      step: (actions) => {
        calls++
        assert.deepEqual(actions, [8])
        return recorded
      },
      close: () => {
        closed++
      },
    })),
  )
  const { session, tokens } = take(registry.openSession({ space, slots: ['A'] }))
  try {
    const [row] = take(
      await registry.resetBatch({ session, request: 1, rows: [{ token: tokens[0], seed }] }),
    ).rows
    const step = async (request, action) =>
      take(
        await registry.stepBatch({ session, request, rows: [{ token: row.token, actions: [action] }] }),
      ).rows[0]
    if (label === 'valid') {
      assert.equal(row.status, 'ready')
      assert.deepEqual(row.token, { slot: 'A', generation: 1, episode: 1, decision: 0 })
      assert.equal((await step(2, 1)).code, 'training.action')
      assert.equal(calls, 0)
      const second = await step(3, 8)
      assert.equal(second.status, 'ready')
      assert.equal(second.token.decision, 1)
      assert.deepEqual(second.point, recorded)
      assert.equal(calls, 1)
    } else {
      assert.equal(row.code, 'training.unknown')
      assert.equal((await step(2, 8)).code, 'training.isolated')
      assert.equal(calls, 0)
    }
    console.log(label, row.code ?? row.status, { calls })
  } finally {
    take(await registry.closeSession(session))
    assert.equal(closed, 1)
  }

  // Optional control: replay just the two recorded points through the unmodified gRPC transport.
  if (label === 'valid' && process.argv[2] === '--wire') {
    const { listenTraining } = await import('../../packages/hosting-grpc/server.mjs')
    const { execFile } = await import('node:child_process')
    const { promisify } = await import('node:util')
    const server = await listenTraining(registry)
    try {
      const { stdout } = await promisify(execFile)(
        process.argv[3],
        [
          '-B',
          '../../docs/features/reinforcement-learning-example/python.probe.py',
          '--recorded',
          server.address,
        ],
        { timeout: 60000 },
      )
      console.log(stdout.trim())
      assert.equal(calls, 2)
      assert.equal(closed, 2)
    } finally {
      await server.close()
    }
  }
}
