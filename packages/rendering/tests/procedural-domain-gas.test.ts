import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AbilityRuntime, DefinitionRegistry, type Result } from '../../engine/src/gameplay'
import { connectMaterialAttributes, replayMaterialEnvironment } from '../src/features/material'

function read<T>(result: Result<T>): T {
  if (result.status !== 'Succeeded') throw new Error(JSON.stringify(result.failures))
  return result.value
}

test('AbilityRuntime damage commits emit normalized health and localized surface impacts once', () => {
  const registry = new DefinitionRegistry()
  read(
    registry.prepare({
      schemaVersion: 1,
      kind: 'AttributeSet',
      id: 'Stats',
      data: { attributes: [{ id: 'Health', base: 100, min: 0, max: 100 }] },
    }),
  )
  read(
    registry.prepare({
      schemaVersion: 1,
      kind: 'Effect',
      id: 'Strike',
      data: {
        durationType: 'Instant',
        modifiers: [
          { attribute: 'Health', operation: 'Add', magnitude: { kind: 'Scalar', value: -35 } },
        ],
      },
    }),
  )
  const runtime = read(AbilityRuntime.create(registry))
  const actor = read(runtime.createSystem(['Stats']))
  const bridge = connectMaterialAttributes(actor, [
    { source: 'Health', attribute: 'health', range: [0, 100], impact: { at: [0.5, 0.5], radius: 0.2 } },
  ])
  const initial = bridge.drain(1)
  assert.deepEqual(initial, [{ tick: 1, kind: 'gas', attribute: 'health', value: 1 }])
  read(actor.apply('Strike'))
  const hit = bridge.drain(2)
  assert.deepEqual(
    hit.map((e) => e.kind),
    ['gas', 'impact'],
  )
  const state = replayMaterialEnvironment({ width: 9, height: 9 }, [...initial, ...hit], 2)
  assert.equal(state.inputs['gas.health'], 0.65)
  assert.ok(state.damage[40] > state.damage[0])
  assert.equal(state.cracks[40], 1)
  assert.deepEqual(bridge.drain(2), [])
  bridge.dispose()
  read(actor.apply('Strike'))
  assert.deepEqual(bridge.drain(3), [])
  assert.throws(() =>
    connectMaterialAttributes(actor, [{ source: 'Unknown', attribute: 'health', range: [0, 1] }]),
  )
})
