import test from 'node:test'
import assert from 'node:assert/strict'
import { defineWorld } from '../../../src/engine/world'
import { defineWorkspace } from '../src/model/workspace'
import { Editor } from '../src/model/editor'
import { gameCommand, ruleFromForm, usages, type GameEdit } from '../src/panels/game'
import { compileGame } from '../../../src/engine/composition/simulation'
import {
  entity,
  rule,
  component,
  when,
  event,
  increment,
  ref,
  derive,
  above,
  guard,
} from '../../../src/engine/composition/dsl'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import reference from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }

export const createEditor = () => {
  const { simulation, ...world } = source
  return new Editor(defineWorkspace(reference), defineWorld(world), async () => {})
}
export const strike = () =>
  ruleFromForm({
    id: 'wound',
    event: 'damage',
    field: 'Health',
    operation: 'subtract',
    amount: '20',
    condition: 'above',
    threshold: '0',
  })
export const steps = (): GameEdit[] => [
  { kind: 'create', name: 'Player' },
  { kind: 'component', owner: 'Player', value: component('Health', 100) },
  { kind: 'rule', owner: 'Player', value: strike() },
]
test('visual and source rules enter the same engine composition and edit command', async () => {
  const e = createEditor()
  const before = e.game.world,
    layout = e.exportLayout()
  assert.deepEqual(
    strike(),
    rule('wound', when(event('damage'), guard(above(ref('Health'), 0), increment('Health', -20)))),
  )
  const put = (change: GameEdit) => e.edit([gameCommand(e.game, change)])
  for (const change of steps()) assert.ok((await put(change)).ok)
  assert.ok((await put({ kind: 'copy', owner: 'Player', name: 'Enemy' })).ok)
  assert.deepEqual(
    e.game.world.simulation!.game.entities[0],
    entity('Player', component('Health', 100), strike()),
  )
  const start = e.game
  assert.ok(
    (await put({ kind: 'component', owner: 'Enemy', value: derive('Display', ref('Health')) })).ok,
  )
  const world = e.game.world
  assert.ok(usages(world, 'Enemy', 'Health').some((p) => p.includes('rules')))
  assert.ok(usages(world, 'Enemy', 'Health').some((p) => p.includes('components')))
  const result = await put({ kind: 'delete-component', owner: 'Enemy', field: 'Health' })
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'game.inUse')
  assert.equal(e.game.world, world)
  const sim = compileGame(world.simulation!.game).create()
  sim.send('damage', 1, 'Player')
  assert.equal(sim.read(ref('Player', 'Health')), 80)
  assert.equal(sim.read(ref('Enemy', 'Display')), 100)
  assert.deepEqual(e.exportLayout(), layout)
  const { simulation, ...unchanged } = world
  assert.deepEqual(unchanged, before)
  assert.ok((await e.travelGame('undo')).ok)
  assert.deepEqual(e.game.world, start.world)
  const stable = e.game
  for (const change of [
    { kind: 'create', name: 'Enemy' },
    { kind: 'component', owner: 'Player', value: derive('A', ref('A')) },
    {
      kind: 'rule',
      owner: 'Player',
      value: rule('wound', when(event('damage'), increment('unknown', -4))),
      replace: 'wound',
    },
  ] as GameEdit[])
    assert.ok(!(await put(change)).ok)
  assert.equal(e.game, stable)
  assert.ok((await put({ kind: 'delete-entity', owner: 'Enemy' })).ok)
  assert.ok((await put({ kind: 'delete-rule', owner: 'Player', field: 'wound' })).ok)
  assert.ok((await put({ kind: 'delete-component', owner: 'Player', field: 'Health' })).ok)
  assert.deepEqual(e.game.world.simulation!.game.entities, [entity('Player')])
})
test('architecture with the same identifier is independent, references and drafts stay anchored', async () => {
  const e = createEditor()
  const put = (change: GameEdit) => e.edit([gameCommand(e.game, change)])
  assert.ok((await put({ kind: 'create', name: 'west-guard' })).ok)
  assert.ok((await put({ kind: 'component', owner: 'west-guard', value: component('v', 1) })).ok)
  assert.ok((await put({ kind: 'create', name: 'Other' })).ok)
  assert.ok(
    (await put({ kind: 'component', owner: 'Other', value: derive('d', ref('west-guard', 'v')) })).ok,
  )
  assert.deepEqual(e.game.world.architecture.features, source.architecture.features)
  const stale = gameCommand(e.game, {
    kind: 'component',
    owner: 'west-guard',
    replace: 'v',
    value: component('v', 44),
  })
  const failed = await put({ kind: 'delete-entity', owner: 'west-guard' })
  assert.ok(!failed.ok)
  assert.match(failed.error.message ?? '', /Other|entities/)
  assert.ok((await put({ kind: 'delete-entity', owner: 'Other' })).ok)
  assert.ok(!(await e.edit([stale])).ok)
  assert.ok((await put({ kind: 'delete-entity', owner: 'west-guard' })).ok)
  assert.equal(e.target('following'), 'west-guard')
  assert.deepEqual(e.game.world.architecture.features, source.architecture.features)
})
