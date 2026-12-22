import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { rows, records, compileGame } from 'everlight-engine/composition'
import {
  compose,
  path,
  pointAt,
  command,
  stage,
  lower,
  increment,
  every,
  transition,
  state,
  replace,
  insertStage,
  query,
  constant,
} from '@everlight/compose'

const irrigation = compose(
  command('open', rows.not(state('open')), rows.set('open', true)),
  stage('before', 'Irrigate', increment('water', 2)),
)
const harvest = stage(
  'after',
  'Harvest',
  every(state('water'), 4, increment('yield'), transition('open', true, false)),
)
const garden = compose(irrigation, harvest)
function grow(input) {
  const schema = z.strictObject({ water: z.number(), yield: z.number(), open: z.boolean() })
  const bed = rows.rules(records('Bed', 1, schema))
  const program = lower(JSON.parse(JSON.stringify(input)), { interval: 1000, active: state('open') })
  const plan = compileGame(bed.declare({ water: 0, yield: 0, open: false }, program), {
    processors: [bed],
  })
  const sim = plan.create()
  try {
    const api = sim.processor(bed)
    assert.ok(api.command('open'))
    assert.equal(api.command('open'), false)
    sim.advanceToTick(2000)
    return structuredClone(api.state)
  } finally {
    sim.dispose()
  }
}
test('irrigation and harvest combine without any game, GAS or rendering dependency', () => {
  const drip = replace(garden, 'stage', 'Irrigate', stage('before', 'Drip', increment('water')))
  assert.deepEqual(grow(compose(drip, query('water', state('water')))), {
    water: 2,
    yield: 0,
    open: true,
  })
  assert.deepEqual(grow(garden), { water: 4, yield: 1, open: false })
  assert.deepEqual(grow(replace(garden, 'stage', 'Harvest')), { water: 4, yield: 0, open: true })
})
test('conflicts, missing stages, invalid clocks and non-data fail at authoring', () => {
  assert.throws(() => compose(irrigation, garden))
  assert.throws(() => replace(garden, 'query', 'missing'))
  assert.throws(() => lower(garden))
  assert.throws(() => lower(garden, { interval: 0, active: true }))
  assert.throws(() => compose(constant('x', () => null)))
})

test('a new rule inherits its anchor phase and observes ordered writes after a JSON round trip', () => {
  const bonus = insertStage(
    garden,
    'after',
    'Irrigate',
    'Bonus',
    rows.when(rows.eq(state('water'), 4), [increment('yield', 2)]),
  )
  const early = insertStage(
    garden,
    'before',
    'Irrigate',
    'Bonus',
    rows.when(rows.eq(state('water'), 4), [increment('yield', 2)]),
  )
  assert.equal(grow(bonus).yield, 3)
  assert.equal(grow(early).yield, 1)
  const rain = insertStage(garden, 'before', 'Harvest', 'Rain', rows.set('water', 4))
  assert.deepEqual(grow(rain), { water: 4, yield: 1, open: false })
  assert.equal(grow(insertStage(garden, 'after', 'Harvest', 'Rain', rows.set('water', 4))).yield, 0)
  assert.equal(grow(garden).yield, 1)
  assert.throws(() => insertStage(garden, 'after', 'Absent', 'Bonus', increment('water')), /Missing/)
  assert.throws(
    () => insertStage(garden, 'after', 'Harvest', 'Harvest', increment('water')),
    /Duplicate/,
  )
  assert.throws(() => compose({ ...garden, version: 2 }))
})

test('a sampled path is plain data and can be queried independently of any simulation', () => {
  const curve = JSON.parse(
    JSON.stringify(
      path([
        [0, 0],
        [5, 0],
        [10, 0],
      ]),
    ),
  )
  assert.deepEqual(pointAt(curve, -1), { x: 0, y: 0 })
  assert.deepEqual(pointAt(curve, 6), { x: 6, y: 0 })
  assert.deepEqual(pointAt(curve, 99), { x: 10, y: 0 })
  assert.throws(
    () =>
      path([
        [0, 0],
        [0, 0],
      ]),
    /Degenerate/,
  )
})
