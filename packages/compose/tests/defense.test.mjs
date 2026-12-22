import { test } from 'node:test'
import assert from 'node:assert/strict'
import { path, replace } from '@everlight/compose'
import { defense, defaultKeys, defaultLabels, group, open, forecast } from '@everlight/compose/defense'
import { spells as s } from 'everlight-engine/gameplay'

const config = {
  id: 'City',
  seed: 42,
  interval: 100000,
  keys: defaultKeys,
  labels: defaultLabels,
  base: { id: 'Keep', position: { x: 100, y: 0 }, attributes: 'Fort', health: 2 },
  routes: {
    road: path([
      [0, 0],
      [100, 0],
    ]),
  },
  sites: [{ x: 0, y: 2 }],
  units: { runner: { hp: 10, speed: 25, armor: 1, radius: 1, leak: 2, bounty: 3 } },
  towers: {
    archer: {
      cost: 20,
      upgrade: 10,
      range: [50, 100],
      power: [8, 16],
      delay: [0.3, 0.1],
      attack: 'Dart',
    },
  },
  waves: [{ entries: group('road', 'runner', 2, 0, 8) }],
  economy: {
    currency: 'Gold',
    balance: 80,
    energy: 'Mana',
    initial: 3,
    capacity: 4,
    refund: 0.5,
    receipt: 'Paid',
  },
  attributes: {
    route: 'Street',
    unit: 'Enemy',
    armor: 'Shield',
    velocity: 'Pace',
    auraTag: 'Signal.Active',
  },
  rewards: { waveFunds: 5, waveEnergy: 1 },
  combat: { warning: 0.75, minDamage: 1 },
}
const ice = s.effect('Ice', s.duration(s.seconds(1)), s.change('Pace', -1))
const skills = {
  attacks: [s.compose(s.impact, 'Dart', s.append(s.cue('Dart.Hit')))],
  effects: [ice],
  action: s.ability('Freeze', s.commit('Pay', s.pay(s.cost('Mana', 1))), s.apply(s.target(), ice)),
}
test('a single road with no support towers, special units or permutations', () => {
  const game = defense(config, skills)
  const run = open(game)
  const build = { op: 'build', spot: 0, kind: 'archer' }
  const before = run.run.snapshot()
  assert.equal(forecast(run, build, 1).power, 8)
  assert.deepEqual(run.run.snapshot(), before)
  assert.ok(run.order(build))
  assert.ok(run.start())
  run.tick()
  assert.equal(run.units[0].d, 2.5)
  assert.equal(run.health(run.units[0]), 3)
  assert.ok(run.cast('road'))
  const resumed = open(game, JSON.parse(JSON.stringify(run.run.snapshot())))
  try {
    for (const h of [run, resumed]) {
      h.tick()
      assert.equal(h.units[0].d, 2.5)
      for (let i = 0; i < 20; i++) h.tick()
      assert.equal(h.state.phase, 'victory')
      assert.equal(h.base.read('Gold'), 66)
    }
    assert.deepEqual(run.run.snapshot(), resumed.run.snapshot())
  } finally {
    run.run.dispose()
    resumed.run.dispose()
  }
})
test('removing movement affects only the derived plan', () => {
  const game = defense(config, skills)
  const fixed = defense(
    config,
    skills,
    replace(JSON.parse(JSON.stringify(game.module)), 'stage', 'Movement'),
  )
  for (const match of [fixed, game]) {
    const h = open(match)
    try {
      h.start()
      for (let i = 0; i < 50; i++) h.tick()
      assert.equal(h.state.phase, match === fixed ? 'active' : 'loss')
    } finally {
      h.run.dispose()
    }
  }
})
test('bad references, malformed paths and conflicting state fields fail at authoring time', () => {
  assert.throws(() => defense({ ...config, routes: {} }, skills), /Unknown route/)
  assert.throws(() => defense(config, { ...skills, attacks: [] }), /Missing attack/)
  assert.throws(
    () => defense({ ...config, keys: { ...defaultKeys, uses: 'sent' } }, skills),
    /Conflicting/,
  )
  assert.throws(
    () =>
      path([
        [0, 0],
        [0, 0],
      ]),
    /Degenerate/,
  )
})
