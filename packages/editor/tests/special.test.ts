import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seconds } from '../../../src/engine/chrono/units'
import mountain from '../../../examples/studio/worlds/09-matterhorn.json' with { type: 'json' }
import layered from '../../../examples/studio/worlds/08-romsdalen.json' with { type: 'json' }
import { defineWorld } from '../../../src/engine/world'
import { evaluate } from '../../../src/engine/time'
import { Screen } from '../../../src/engine/ui'
import { planWorld, type WorldCommand } from '../src/model/edit'
import { getParameter, shaderPaths } from '../src/model/parameters'
import { uiDocument, reviseUI } from '../src/model/widgets'
import original from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }

const world = defineWorld(original)
const version = { document: 'world', revision: 0 }
const base = { id: 'world', revision: 0, world }
test('track operations quantize samples once and reject missing or protected endpoints', () => {
  const { eye, target } = world.camera[0]
  const key = { ...version, kind: 'keyframe' as const, at: 5.003, pose: { eye, target, fov: 68 } }
  const insert = planWorld(base, [key])
  assert.ok(insert.ok)
  const next = insert.value.world
  assert.equal(next.camera.length, 5)
  assert.deepEqual(next.camera[1], { at: 5, ...key.pose })
  assert.equal(evaluate(next, 5).pose.fov, 68)
  for (const at of [-1, 0, 4, 30, 31]) {
    assert.ok(!planWorld(base, [{ ...version, kind: 'removeKey', at }]).ok)
  }
  assert.ok(!planWorld(base, [{ ...key, at: 31 }]).ok)
  const remove = planWorld(insert.value, [{ ...version, revision: 1, kind: 'removeKey', at: 5 }])
  assert.ok(remove.ok)
  assert.deepEqual(remove.value.world, world)
})
test('simulation rule edits resolve owner and stable rule identity, validate IR, and stay atomic', () => {
  const rule = structuredClone(world.simulation!.game.entities[0].rules[0])
  rule.trigger = { kind: 'at', time: seconds(7) }
  const change = { ...version, kind: 'rule' as const, owner: 'Corona', rule: 'front', value: rule }
  const result = planWorld(base, [change])
  assert.ok(result.ok)
  assert.equal(evaluate(result.value.world, 5).environment.clouds, world.environment.clouds)
  assert.notEqual(evaluate(world, 5).environment.clouds, world.environment.clouds)
  const toggle = { ...version, kind: 'simulation' as const, enabled: false, intensity: 0.3 }
  for (const bad of [
    { ...change, owner: 'missing' },
    { ...change, rule: 'sunbreak' },
    { ...change, value: { ...rule, effects: [] } },
  ]) {
    assert.ok(!planWorld(base, [toggle, bad]).ok)
    assert.equal(world.simulation!.enabled, undefined)
  }
  const stop = planWorld(base, [toggle])
  assert.ok(stop.ok)
  assert.equal(evaluate(stop.value.world, 5).environment.clouds, world.environment.clouds)
})
test('surface uniforms use the real engine defaults, ranges, and public frame paths', () => {
  const paths = [
    'terrain.materialLayers.rock',
    'terrain.wetness',
    'terrain.weathering',
    'terrain.snowDrift',
  ] as const
  const changes: WorldCommand[] = paths.map((path) => ({
    ...version,
    kind: 'parameter',
    path,
    unit: 'factor',
    value: 0.7,
  }))
  const frame = evaluate(world, 0)
  assert.deepEqual(
    paths.map((path) => getParameter(world, path)),
    [frame.materialLayers.rock, frame.wetness, frame.weathering, frame.snowDrift],
  )
  assert.ok(!planWorld(base, changes).ok)
  assert.deepEqual(shaderPaths(world), ['render.bloom', 'render.exposure'])
  assert.ok(!shaderPaths(defineWorld(mountain)).includes('terrain.materialLayers.rock'))
  assert.ok(shaderPaths(defineWorld(layered)).includes('terrain.materialLayers.rock'))
  const result = planWorld({ ...base, world: defineWorld(mountain) }, changes)
  assert.ok(result.ok)
  const updated = evaluate(result.value.world, 0)
  assert.deepEqual(
    [updated.materialLayers.rock, updated.wetness, updated.weathering, updated.snowDrift],
    [0.7, 0.7, 0.7, 0.7],
  )
  assert.ok(
    !planWorld({ ...base, world: defineWorld(layered) }, [
      { ...version, kind: 'parameter', path: 'terrain.materialLayers.rock', value: 3, unit: 'factor' },
    ]).ok,
  )
  assert.equal(world.terrain.materialLayers, undefined)
})
test('separate UI declaration accepts only engine widgets, tracks revision and reads current frame', () => {
  const source = uiDocument()
  const change = reviseUI(
    source,
    source.revision,
    source.tree.map((t) => ({ ...t, width: 282, anchor: 'top-left' })),
  )
  assert.ok(change.ok)
  assert.equal(change.value.revision, 1)
  assert.ok(!reviseUI(change.value, 0, source.tree).ok)
  assert.ok(!reviseUI(change.value, 1, [{ kind: 'script', url: 'external' }]).ok)
  const screen = new Screen()
  screen.commit(change.value.tree)
  screen.present(evaluate(world, 5))
  assert.equal(screen.item('panel')!.rect.width, 282)
  assert.equal(screen.item('cover')!.ratio, evaluate(world, 5).environment.clouds)
  assert.equal(source.revision, 0)
  assert.ok(source.tree[0].kind === 'panel')
  assert.equal(source.tree[0].width, 240)
  assert.deepEqual(defineWorld(original), world)
})
