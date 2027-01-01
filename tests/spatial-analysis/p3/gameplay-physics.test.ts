import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as world from 'everlight-engine/composition'
import * as op from 'everlight-engine/operation'
import * as query from 'everlight-engine/query'
import { constraint } from 'everlight-engine/constraints'
import { gameplay, physics } from 'everlight-engine/observation/analysis'

function take<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const area = [
  [0, -2],
  [2, 0],
] as const
const clock = {
  scope: 'game',
  generation: 1,
  producerClock: 'clock',
  frameOfReference: 'm',
  originRevision: 0,
  hz: 10,
  first: 0,
  end: 100,
  startSeconds: 0,
  committedThrough: 9,
}
const input: gameplay.Survey = {
  bounds: area,
  width: 2,
  height: 1,
  cells: [{ open: true }, { open: true }],
  window: [0, 1],
  clock,
  sites: [],
  encounters: [],
}

test('A28 / live world query and a serializable region operation / one targeted move', () => {
  function actor(name: string, x: number, z: number) {
    return world.entity(
      name,
      world.component('XM', x),
      world.component('ZM', z),
      world.when(world.targeted(world.event('moveX')), world.set('XM', world.payload())),
    )
  }
  const game = world.game(
    actor('West', -1, -1),
    actor('East', 1, -1),
    actor('South', 1, 1),
    actor('Border', 0, 0),
    query.select('Actors', ['XM', 'ZM']),
  )
  const simulation = world.compileGame(JSON.parse(JSON.stringify(game))).create()
  const table = simulation.track({ x: world.ref('XM'), z: world.ref('ZM') }, () => true)
  const inputs = { actors: z.array(z.strictObject({ id: z.string(), x: z.number(), z: z.number() })) }
  const selected = gameplay.within(op.inputs(inputs).actors, area)
  const document = op.collection.count(selected)
  const plan = take(op.compile(JSON.parse(JSON.stringify(document)) as typeof document, { inputs }))
  const session = take(plan.open({ inputs: { actors: table } }))
  try {
    function observe() {
      const sites = simulation.select('Actors').map((entity) => ({
        ...simulation.handle(entity),
        x: simulation.read(world.ref(entity, 'XM')),
        z: simulation.read(world.ref(entity, 'ZM')),
      }))
      const histogram = gameplay.survey({ ...input, sites })
      assert.equal(session.read(), histogram.entities)
      return [session.read(), histogram.entityDensity]
    }
    const before = observe()
    simulation.send('moveX', 1.5, 'West')
    const after = observe()
    assert.deepEqual(
      [before, after],
      [
        [1, 0.25],
        [2, 0.5],
      ],
    )
    assert.equal(simulation.read(world.ref('Border', 'XM')), 0)
    console.log(JSON.stringify({ case: 'A28', before, after, mode: session.mode.kind }))
  } finally {
    session.dispose()
    table.dispose()
    simulation.dispose()
  }
})

test('A28 / one encounter per committed ID / exposure, blocked cells, area and origin-specific paths', () => {
  const hit = { id: 'e1', tick: 2, x: 0.5, z: -1 }
  const source: gameplay.Survey = {
    ...input,
    bounds: [
      [0, -2],
      [3, 0],
    ],
    width: 3,
    cells: [
      { open: true, travelCost: 5, sight: { visible: 3, tested: 4 }, dwellSeconds: 1 },
      { open: true, travelCost: null, sight: { visible: 0, tested: 0 } },
      { open: false },
    ],
    sites: [
      { id: 'a', generation: 1, x: 0.5, z: -1, resource: 4, influence: { strength: 2, radiusM: 2 } },
      { id: 'b', generation: 1, x: 2, z: -1, resource: 9 },
    ],
    encounters: [hit, { ...hit, id: 'blocked', x: 2 }, { ...hit, id: 'later', tick: 10 }],
  }
  const result = gameplay.survey(source)
  assert.deepEqual(gameplay.survey({ ...source, encounters: [...source.encounters, hit] }), result)
  assert.deepEqual(
    [result.entities, result.areaM2, result.encounters, result.exposure, result.encounterRate],
    [1, 4, 1, 1, 0.25],
  )
  assert.equal(result.navigationCoverage, 2 / 3)
  assert.equal(result.reachability, 0.5)
  assert.deepEqual(
    result.map.map((c) => c?.influence),
    [2, 1, undefined],
  )
  assert.deepEqual(
    result.map.map((c) => c?.visibility),
    [0.75, null, undefined],
  )
  assert.equal(result.map[2], null)
  const cell = result.map[0]!
  assert.deepEqual(
    [cell.resources, cell.amount, cell.activity, cell.travelCost, cell.encounterRate],
    [1, 4, 0.5, 5, 0.5],
  )
  assert.equal(gameplay.disparity(cell.entityDensity, result.map[1]!.entityDensity), 1)
  assert.equal(gameplay.disparity(null, 1), null)
  for (const window of [
    [1, 1],
    [1, 2],
  ] as const) {
    const obs = gameplay.survey({ ...input, encounters: [hit], window })
    assert.deepEqual(
      [obs.encounters, obs.exposure, obs.encounterRate, obs.missing],
      [0, 0, null, window[1] - window[0]],
    )
  }
  const partial = gameplay.survey({ ...input, encounters: [hit], window: [0, 2] })
  assert.deepEqual(
    [partial.encounters, partial.exposure, partial.missing, partial.encounterRate],
    [1, 1, 1, 0.25],
  )
  assert.throws(
    () => gameplay.survey({ ...input, encounters: [hit, { ...hit, x: 1 }] }),
    /eventIdentity/,
  )
  assert.throws(
    () => gameplay.survey({ ...input, sites: [source.sites[0], source.sites[0]] }),
    /entityIdentity/,
  )
  const none = gameplay.survey({ ...input, cells: [{ open: false }, { open: false }] })
  assert.deepEqual([none.entityDensity, none.encounterRate, none.reachability], [null, null, null])
})

test('A28 / measured constraint residuals / signed cancellation, inactive rule and exact tolerance', () => {
  const state = { frames: {}, values: { left: -0.25, right: 1.25, angle: 0.25 } }
  const pair = [constraint.limit('low', 'left', 0, 1, 'm'), constraint.limit('high', 'right', 0, 1, 'm')]
  const hidden = constraint.enable(false, constraint.limit('sleep', 'absent', 0, 1, 'm'), 'resting')
  const { rows, summaries } = physics.residuals(state, [...pair, hidden])
  assert.deepEqual(
    rows.map((r) => r.components),
    [[-0.25], [0.25], []],
  )
  assert.equal(rows[2].reason, 'resting')
  const summary = summaries[0]
  assert.deepEqual(summary, {
    kind: 'limit',
    unit: 'm',
    count: 2,
    inactive: 1,
    componentMeans: [0],
    signedMean: 0,
    meanMagnitude: 0.25,
    violations: 2,
    violationRate: 1,
  })
  assert.deepEqual(physics.residuals(state, pair).summaries[0], { ...summary, inactive: 0 })
  const angle = constraint.tolerance(0.25, constraint.limit('bend', 'angle', 0, 0, 'rad'))
  const mixed = physics.residuals(state, [...pair, angle])
  assert.deepEqual(
    mixed.summaries.map((g) => [g.unit, g.count, g.violationRate]),
    [
      ['m', 2, 1],
      ['rad', 1, 0],
    ],
  )
  assert.equal(mixed.rows[2].tolerance, 0.25)
  const sleeping = physics.residuals(state, [hidden]).summaries[0]
  assert.deepEqual(
    [sleeping.count, sleeping.signedMean, sleeping.meanMagnitude, sleeping.violationRate],
    [0, null, null, null],
  )
  assert.throws(() => physics.residuals(state, [...pair, pair[0]]), /constraintIdentity/)
  console.log(JSON.stringify({ case: 'A28', summary }))
})
