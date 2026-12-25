import test from 'node:test'
import assert from 'node:assert/strict'
import { compileGame } from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  effect,
  gameplay,
  type Result,
} from '../../packages/engine/src/gameplay/index.js'

const module = AbilityRuntime.processor()
const plan = compileGame(
  gameplay({
    definitions: [effect('Aura', { duration: 3, cue: 'FX.Aura' })],
    actors: [{ id: 'Beacon', attributes: [] }],
  }),
  { processors: [module] },
)

function ok<T>(result: Result<T>) {
  if (result.status !== 'Succeeded') assert.fail(JSON.stringify(result))
  return result.value
}

function setup() {
  const run = plan.create(),
    owner = run.processor(module).actor('Beacon')
  const east = ok(owner.addCue('FX.Lamp', { parameters: { side: 'East' } }))
  ok(owner.apply('Aura'))
  const west = ok(owner.addCue('FX.Lamp', { parameters: { side: 'West' }, combat: { sourceId: 4 } }))
  ok(owner.updateCue(east, { magnitude: 2 }))
  ok(owner.emitCue('FX.Burst'))
  run.advanceTo(1)
  return { run, owner, east, west }
}

test('reacquire only the two manual lamps on the new branch and resume by instance', () => {
  const { run, owner, east, west } = setup()
  const saved = run.snapshot()
  assert.equal(owner.readManualCues('FX')[0].handle, east)
  assert.equal(owner.readManualCues()[1].handle, west)
  assert.deepEqual(run.snapshot(), saved)
  const restored = plan.restore(JSON.parse(JSON.stringify(saved)))
  const copy = restored.processor(module).actor('Beacon')
  assert.deepEqual(copy.readManualCues('FX.Aura'), [])
  const lamps = copy.readManualCues('FX.Lamp')
  assert.deepEqual(
    lamps.map(({ state }) => [state.parameters?.side, state.magnitude, state.sourceId]),
    [
      ['East', 2, owner.id],
      ['West', undefined, 4],
    ],
  )
  assert.ok(Object.isFrozen(lamps[1].state.parameters))
  assert.notEqual(lamps[1].handle, west)
  assert.deepEqual(restored.snapshot(), saved)
  const events: unknown[] = []
  const listener = ok(
    copy.cues.subscribeWithSnapshot((s) => events.push([s.kind, s.cueInstanceId, s.cursor])),
  )
  assert.deepEqual(
    listener.snapshot.map((s) => [s.kind, s.cueTag, s.cueInstanceId, s.remaining]),
    [
      ['WhileActive', 'FX.Lamp', 1, null],
      ['WhileActive', 'FX.Lamp', 3, null],
      ['WhileActive', 'FX.Aura', 2, 2],
    ],
  )
  assert.equal(copy.removeCue(west).status, 'Rejected')
  ok(copy.updateCue(lamps[1].handle, { stacks: 3 }))
  assert.equal(ok(copy.removeCue(lamps[0].handle)), true)
  assert.equal(ok(copy.removeCue(lamps[0].handle)), false)
  assert.deepEqual(events, [])
  ok(listener.resume())
  restored.advanceTo(3)
  assert.deepEqual(events, [
    ['Updated', 3, 6],
    ['Removed', 1, 7],
    ['Removed', 2, 8],
  ])
  assert.equal(copy.readManualCues().length, 1)
  assert.equal(copy.readManualCues()[0].state.stacks, 3)
  assert.equal(owner.readManualCues().length, 2)
  assert.equal(ok(copy.removeCue(lamps[1].handle)), true)
  listener.unsubscribe()
  restored.dispose()
  run.dispose()
})

for (const fault of [
  'key',
  'target',
  'source',
  'combat',
  'tag',
  'effect',
  'stacks',
  'duplicate',
  'instance',
  'cursor',
  'order',
  'nextId',
]) {
  test('rejected cue checkpoint preserves the live branch · ' + fault, () => {
    const { run, owner, west } = setup()
    const before = run.snapshot()
    const broken = JSON.parse(JSON.stringify(before))
    const { manual, cues } = broken.processors[0].state.actors[0]
    const lamp = manual[1][1]
    switch (fault) {
      case 'key':
        lamp.key = 'manual:200'
        cues.active[1].key = lamp.key
        break
      case 'target':
        lamp.targetId++
        break
      case 'source':
        lamp.sourceId++
        break
      case 'combat':
        lamp.combat.origin = [1, 2]
        break
      case 'tag':
        lamp.cueTag = 'Bad tag'
        break
      case 'effect':
        lamp.effectId = 1
        break
      case 'stacks':
        lamp.stacks = -1
        break
      case 'duplicate':
        manual.push(manual[1])
        break
      case 'instance':
        cues.active[1].cueInstanceId = cues.active[0].cueInstanceId
        break
      case 'cursor':
        cues.active[1].cursor = cues.active[0].cursor
        break
      case 'order':
        cues.active[1].cursor = 1
        break
      case 'nextId':
        cues.nextId = cues.cursor + 1
        break
    }
    assert.equal(plan.tryRestore(broken).ok, false)
    assert.equal(run.rollback(broken).ok, false)
    assert.deepEqual(run.snapshot(), before)
    assert.equal(ok(owner.removeCue(west)), true)
    run.dispose()
  })
}
