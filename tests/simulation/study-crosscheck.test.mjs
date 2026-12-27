import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { Simulation } from '../../packages/engine/src/simulation/index.ts'
import { measure, runStudy } from '../../examples/training/experiment.mjs'

// Only the declaration and the original integer actions are inputs. In
// particular, no stored outcome, score or first-difference flag is an oracle.
const { spec, matches: recordings } = JSON.parse(
  readFileSync(new URL('../../docs/measurements/simulation/03/study.json', import.meta.url), 'utf8'),
)
const tapes = new Map(recordings.map(({ id, inputs }) => [id, inputs]))

function replay(id, seed, variant, inputs) {
  const config = {
    seed,
    episode: 1,
    limit: spec.decisions * 12,
    layout: { count: spec.obstacles },
    arena: { ...spec.rules, ...variant },
    timing: 'fixed',
  }
  const sim = new Simulation(id)
  try {
    const frames = [sim.reset(config)],
      samples = []
    for (const actions of inputs) {
      if (frames.at(-1).reason !== 'initial' && frames.at(-1).reason !== 'decision') break
      sim.act(frames.at(-1).token, actions)
      let next
      do {
        next = sim.advance(1)
        samples.push(sim.inspect().state)
      } while (!next)
      frames.push(next)
    }
    return { samples, frames }
  } finally {
    sim.dispose()
  }
}

// Compute damage directly from the change in enemy HP, not the metrics
// stream. Both sides pay time and only the terminal winner gets a bonus.
function checkScores(match, frames, seat) {
  const enemy = seat === 'blue' ? 'red' : 'blue'
  const start = frames[0].state,
    last = frames.at(-1)
  const dealt = start[enemy].hp - last.state[enemy].hp
  const taken = start[seat].hp - last.state[seat].hp
  const outcome = last.reason === seat ? 1 : last.reason === enemy ? -1 : 0
  const net = (dealt - taken) / 100 - last.tick / 12000
  const m = match.metrics
  assert.ok(Math.abs(m.damage - dealt) < 1e-10)
  assert.equal(m.survivalSeconds, last.tick / 120)
  assert.ok(Math.abs(m.original - net - outcome) < 1e-10)
  assert.ok(Math.abs(m.rescored - net - outcome * spec.victoryWeight) < 1e-10)
  for (const [skill, values] of m.skills.entries()) {
    const selected = tapes.get(match.id).filter((a) => a[seat] % 3 === skill).length
    const rejected = frames
      .flatMap((f) => f.events)
      .filter((e) => e.kind === 'rejected' && e.skill === skill && e.source === seat).length
    assert.deepEqual(values, { selected, rejected, rate: selected ? rejected / selected : null })
  }
}

function checkFirst(first, base, alt, field) {
  const k = alt.findIndex((state, i) => state.blue[field] !== base[i].blue[field])
  assert.ok(k >= 0)
  assert.deepEqual(alt.slice(0, k), base.slice(0, k))
  assert.deepEqual(
    [first.tick, first.decision, first.field, first.before, first.after],
    [k + 1, Math.floor(k / 12) + 1, 'state.blue.' + field, base[k].blue[field], alt[k].blue[field]],
  )
}

test('16 recorded duels reproduce outcomes, scores and the first physical tick for both policies and fixed inputs', async () => {
  const report = await runStudy(spec, { workers: 2 })
  const summary = {}
  let checked = 0
  assert.equal(report.matches.length, 16)
  assert.equal(report.pairs.length, 12)
  for (const seed of spec.seeds)
    for (const seat of ['blue', 'red']) {
      const key = (name) => [name, seed, seat].join('_')
      const original = tapes.get(key('base'))
      const base = replay(key('base'), seed, {}, original)
      for (const { field, value } of [{ field: 'base' }, ...spec.candidates]) {
        const id = key(field)
        const match = report.matches.find((m) => m.id === id)
        assert.deepEqual(match.inputs, tapes.get(id), id)
        const alt = field === 'base' ? base : replay(id, seed, { [field]: value }, tapes.get(id))
        assert.deepEqual(alt.frames, match.frames, id)
        checkScores(match, alt.frames, seat)
        checked += alt.frames.length - 1
        const result = alt.frames.at(-1).reason
        const totals = (summary[field] ??= {
          wins: 0,
          draws: 0,
          losses: 0,
          limits: 0,
          valid: 0,
          failed: 0,
          missing: 0,
        })
        assert.ok(['draw', 'red', 'blue'].includes(result))
        totals.valid++
        totals[result === 'draw' ? 'draws' : result === seat ? 'wins' : 'losses']++
        if (field === 'base') continue
        const pair = report.pairs.find((p) => p.candidate === id)
        const change = { damage: 'hp', cooldownTicks: 'cooldown', speed: 'x' }[field]
        const fixed = replay(id, seed, { [field]: value }, original)
        assert.deepEqual(pair.outcomes, [base.frames.at(-1).reason, result])
        assert.equal(pair.fixed.refused, null)
        checkFirst(pair.firstState, base.samples, alt.samples, change)
        checkFirst(pair.fixed.first, base.samples, fixed.samples, change)
      }
    }
  assert.equal(checked, 728)
  assert.deepEqual(report.summary, summary)
  assert.equal(report.failed, 0)
})

test('rescore a frozen victory without a single world turn', (t) => {
  const game = new Simulation('victory')
  const initial = game.reset({ seed: 71, arena: { damage: 100 } })
  const frames = [initial, game.step(initial.token, { blue: 1, red: 0 })]
  const saved = structuredClone(frames)
  game.dispose()
  const advance = t.mock.method(Simulation.prototype, 'advance', () => assert.fail('world advanced'))
  for (const weight of [0, 1, 2]) {
    const result = measure(frames, 'blue', weight)
    assert.equal(result.rescored, result.original - 1 + weight)
  }
  assert.equal(advance.mock.callCount(), 0)
  assert.deepEqual(frames, saved)
})

test('changing the training map preserves the held-out matchup and frozen opponent tape', () => {
  const saved = JSON.parse(
    readFileSync(
      new URL('../../docs/measurements/simulation/04/evaluation.json', import.meta.url),
      'utf8',
    ),
  )
  assert.equal(saved.history, saved.before)
  assert.notEqual(saved.history, saved.after)
  const game = saved.games.find((g) => g.blue === 'after' && g.red === 'history')
  assert.equal(game.seed, 2147483719)
  const replayOpponent = () =>
    game.trace.map(({ actions: [blue, red], blueReward }) => {
      const f = evaluation.step(evaluation.observe().token, { blue, red })
      assert.ok(Math.abs(f.rewards.blue - blueReward) < 1e-9)
      return { ...f, token: { ...f.token, generation: 0 } }
    })
  const training = new Simulation('training'),
    evaluation = new Simulation('evaluation')
  try {
    const original = { seed: 71, episode: 1, layout: { count: 2 } }
    const evalKey = { seed: game.seed, episode: 1, limit: 1200 }
    training.reset(original)
    evaluation.reset(evalKey)
    const before = replayOpponent()
    assert.equal(before.at(-1).reason, game.reason)
    evaluation.reset(evalKey)
    const held = evaluation.snapshot()
    const branch = training.fork()
    try {
      const next = { ...original, episode: 2, layout: { count: 4 } }
      assert.equal(training.inspect().init.settings.obstacles.length, 2)
      training.reset(next)
      assert.equal(training.inspect().init.settings.obstacles.length, 4)
      assert.equal(branch.inspect().init.settings.obstacles.length, 2)
      assert.deepEqual(evaluation.snapshot(), held)
      assert.deepEqual(replayOpponent(), before)
    } finally {
      branch.dispose()
    }
  } finally {
    training.dispose()
    evaluation.dispose()
  }
})
