import test from 'node:test'
import assert from 'node:assert/strict'
import { compileGame } from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  gameplay,
  attributeSet,
  abilitySet,
  cast,
  contribution,
  type Result,
} from '../../packages/engine/src/gameplay/index.js'

const module = AbilityRuntime.processor()
const options = { processors: [module] }
const library = gameplay({
  definitions: [
    attributeSet('Stores', { id: 'Fuel', base: 10, min: 0, max: 15 }),
    attributeSet(
      'Tools',
      { id: 'Capacity', base: 6 },
      { id: 'Tools', base: 4, maximumAttribute: 'Capacity' },
    ),
    abilitySet('Pack', { attributes: ['Tools'] }),
    contribution('Smelt', 'Fuel', -2),
    cast(
      'Deliver',
      {},
      { op: 'wait', until: { mode: 'all', conditions: [{ kind: 'delay', seconds: 2 }] } },
      { op: 'apply', effect: 'Smelt', to: 'target' },
    ),
  ],
  actors: [
    { id: 'Smith', attributes: ['Stores'], timeOrder: -1, grants: ['Deliver'] },
    { id: 'Mill', attributes: ['Stores'] },
  ],
})
const plan = compileGame(library, options)
const ok = <T>(result: Result<T>) => {
  if (result.status !== 'Succeeded') assert.fail(JSON.stringify(result))
  return result.value
}
const copy = (value: unknown) => JSON.parse(JSON.stringify(value))
function setup() {
  const run = plan.create(),
    api = run.processor(module)
  const smith = api.actor('Smith'),
    mill = api.actor('Mill')
  ok(smith.tryActivate(smith.readGrants()[0], mill))
  ok(mill.applySet('Pack'))
  run.advanceTo(0.75)
  return { run, api, smith, mill }
}

for (const change of [
  'renamed',
  'redirected',
  'missing',
  'alias',
  'time order',
  'missing wait',
  'cast target',
  'ability handle',
  'definition override',
  'equipment ownership',
])
  test('invalid checkpoint preserves the running branch · ' + change, () => {
    const { run, api, smith, mill } = setup()
    const before = run.snapshot()
    const broken = copy(before),
      data = broken.processors[0].state
    const [first, second] = data.actors
    switch (change) {
      case 'renamed':
        data.named[0][0] = 'Unknown'
        break
      case 'redirected':
        data.named.reverse()
        data.named[0][0] = 'Smith'
        data.named[1][0] = 'Mill'
        break
      case 'missing':
        data.named.pop()
        break
      case 'alias':
        data.named.push(['Decoy', 1])
        break
      case 'time order':
        second.timeOrder = -4
        break
      case 'missing wait':
        first.waits = []
        break
      case 'cast target':
        first.activations[0].target = 1
        break
      case 'ability handle':
        first.activations[0].combat.abilityId = 99
        break
      case 'definition override':
        first.attributeSets = []
        break
      case 'equipment ownership':
        second.sets[0].attributes = ['Fuel']
        break
    }
    assert.equal(plan.tryRestore(broken).ok, false)
    assert.equal(run.rollback(broken).ok, false)
    assert.equal(run.processor(module), api)
    assert.equal(api.actor('Smith'), smith)
    assert.deepEqual(run.snapshot(), before)
    run.advanceTo(2)
    assert.equal(mill.read('Fuel'), 8)
    assert.equal(smith.read('Fuel'), 10)
    assert.equal(api.resources().scheduled, 0)
    run.dispose()
  })

test('rebind dynamic attributes from the game and keep cleared, narrowed and equipment ranges', () => {
  const { run, api, mill } = setup()
  ok(mill.setAttributeRange('Fuel', -2))
  ok(mill.setBase('Fuel', 21))
  ok(mill.setAttributeRange('Tools', 0, 2))
  const fresh = ok(api.createSystem(['Stores'], 12))
  ok(fresh.setAttributeRange('Fuel', 0, 7))
  const saved = copy(run.snapshot())
  const next = plan.restore(saved),
    clone = next.processor(module)
  const other = clone.actor('Mill')
  assert.equal(other.read('Fuel'), 21)
  assert.equal(other.read('Tools'), 2)
  assert.equal(clone.resolveSystem(fresh.id)?.read('Fuel'), 7)
  for (const branch of [run, next]) {
    branch.advanceTo(2)
    const actor = branch.processor(module).actor('Mill')
    ok(actor.removeSet(actor.snapshot().sets[0].handle))
    assert.equal(actor.read('Fuel'), 19)
    assert.equal(actor.snapshot().attributes.Tools, undefined)
  }
  assert.deepEqual(next.snapshot(), run.snapshot())
  run.dispose()
  next.dispose()
})
test('a retired named owner stays absent, even after pool replacement and cold restore', () => {
  const { run, mill } = setup()
  const fresh = ok(mill.resetForPool(['Stores']))
  ok(fresh.beginExecution())
  const next = plan.restore(copy(run.snapshot()))
  const restored = next.processor(module)
  assert.throws(() => restored.actor('Mill'), /MissingActor/)
  assert.equal(restored.resolveSystem(fresh.id)!.read('Fuel'), 10)
  next.advanceTo(4)
  assert.equal(restored.resources().active, 0)
  next.dispose()
  run.dispose()
})

test('the current cast keeps its captured level while the next grant uses the new level', () => {
  const { run, smith } = setup()
  ok(smith.setAbilityLevel(smith.readGrants()[0], 5))
  const next = plan.restore(copy(run.snapshot()))
  const restored = next.processor(module).actor('Smith')
  assert.equal(restored.snapshot().activations[0].level, 1)
  assert.equal(restored.snapshot().abilities[0].level, 5)
  next.advanceTo(2)
  ok(restored.tryActivate(restored.readGrants()[0], next.processor(module).actor('Mill')))
  assert.equal(restored.snapshot().activations[0].level, 5)
  run.dispose()
  next.dispose()
})
