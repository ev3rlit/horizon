import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compileModelSource, workshopV2, workshopV3 } from '../packages/engine/src/modeling/source.js'

const sphere = { use: 'distance.sphere@1', options: { id: 'ball', center: [0, 0, 0], radius: 1 } }
const blend = {
  use: 'distance.combine@1',
  options: { id: 'mix', left: 'ball', right: 'ball', operation: 'union' },
}
const grid = {
  use: 'volume.sample@1',
  options: {
    id: 'grid',
    input: 'mix',
    origin: [-1.5, -1.5, -1.5],
    spacing: 0.125,
    count: [25, 25, 25],
    edge: 'reject',
  },
}
const fruit = {
  use: 'volume.surface@1',
  options: { id: 'fruit', input: 'grid', method: 'tetra6', iso: 0 },
}
function link(compose: unknown[], output = 'fruit', defs = workshopV3) {
  return compileModelSource(
    {
      kind: 'modeling.source',
      id: 'fruit',
      unit: 'm',
      angle: 'rad',
      version: 1,
      library: defs.name,
      seed: 42,
      program: { version: 1, compose },
      outputs: [output],
    },
    defs,
  )
}
test('versioned calls sort both distance dependencies and keep fields out of placement roots', () => {
  const calls = [fruit, grid, blend, sphere]
  const result = link(calls)
  assert.deepEqual(result.ok && result.value.calls.map((c) => c.step.options.id), [
    'ball',
    'mix',
    'grid',
    'fruit',
  ])
  assert.equal(link(calls, 'fruit', workshopV2).ok, false)
  for (const id of ['grid', 'mix', 'ball']) assert.equal(link(calls, id).ok, false)
  for (const [right, code] of [
    ['missing', 'missing'],
    ['mix', 'cycle'],
    ['grid', 'cycle'],
    ['cube', 'output'],
  ]) {
    const r = link([
      fruit,
      grid,
      { ...blend, options: { ...blend.options, right } },
      sphere,
      { use: 'shape.box@1', options: { id: 'cube', width: 1, height: 1, depth: 1 } },
    ])
    assert.ok(!r.ok)
    assert.equal(r.error.code, 'model.' + code)
    assert.deepEqual(r.error.path, ['program', 'compose', 2, 'options', 'right'])
  }
})
test('a placement cannot hide an invalid sculpt after binding', () => {
  const ref = { asset: 'plant', version: '1' }
  const stem = { use: 'part.asset@1', options: { id: 'stem', ...ref } }
  const skin = {
    use: 'part.skin@1',
    options: {
      id: 'bound',
      input: 'stem',
      rig: ref,
      weights: ref,
      driver: { id: 'wind', unit: 'm/s', clock: 'tick' },
    },
  }
  const move = { use: 'part.place@1', options: { id: 'placed', input: 'bound', position: [1, 0, 0] } }
  const brush = {
    use: 'part.sculpt@1',
    options: {
      id: 'edit',
      input: 'placed',
      keys: [['stem', 'vertex', 'a']],
      center: [0, 0, 0],
      radius: 1,
      delta: [0, 1, 0],
      falloff: 'quadratic',
    },
  }
  assert.ok(link([stem, skin, move], 'placed').ok)
  const r = link([stem, skin, move, brush], 'edit')
  assert.ok(!r.ok)
  assert.equal(r.error.code, 'model.boundInput')
})
