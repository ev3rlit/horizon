import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initial, openAssetPreview, generateAsset } from '../examples/procedural-modeling/p3-assets.js'
import { armorSource } from '../examples/procedural-modeling/armor.js'
import {
  compareModelEvaluations,
  compileModelSource,
  evaluateModelCandidate,
  selectedFace,
  openModelMaterializer,
  boxSolid,
} from '../packages/engine/src/modeling/index.js'
import { createScenePack } from '../packages/rendering/src/scene/pack.js'
import { value, problem } from './support/operation.js'

for (const asset of ['B04', 'B05'] as const)
  test(asset + ' partial evaluation shares only independent shapes all the way to ScenePack', () => {
    const session = openAssetPreview(asset, 'partial')
    const pack = createScenePack(),
      view = {}
    const states = [
      initial,
      { ...initial, color: '#c47534' },
      { ...initial, color: '#c47534', offsetX: 0.25 },
      { ...initial, color: '#c47534', offsetX: 0.25, lift: 0.3 },
      { ...initial, lift: 0.3, width: 8 },
      initial,
    ]
    let first: ReturnType<typeof generate> | undefined
    function generate(i: number) {
      return value(session(states[i], i))
    }
    for (const [i, edit] of states.entries()) {
      const result = generate(i)
      const full = value(generateAsset(asset, edit, i))
      assert.equal(value(compareModelEvaluations(full.report, result.report)).status, 'match')
      assert.deepEqual(result.world, full.world)
      first ??= result
      const writes: string[] = []
      pack.sync(result.world, view, i)
      assert.equal(pack.count('members'), result.world.instances.length)
      pack.flush({
        generation: () => 1,
        writeTexture() {},
        writeBuffer(id, _, data, done) {
          if (id === 'scene.vertices' || id === 'scene.indices') writes.push(id + ':' + data.byteLength)
          done?.()
        },
      })
      if (i === 0) assert.ok(writes.length)
      if (i === 1 || i === 2) {
        assert.deepEqual(writes, [])
        assert.deepEqual(result.cost.meshes, [])
        assert.deepEqual(result.cost.fixed, [])
        assert.deepEqual(
          result.cost.calls.filter((c) => c.action === 'evaluate').map((c) => c.call),
          asset === 'B04' && i === 2 ? ['grid'] : [],
        )
        for (const [j, m] of result.world.meshes.entries()) assert.equal(m, first.world.meshes[j])
      }
      if (i === 3) {
        assert.equal(result.cost.meshes.length, 1)
        assert.equal(result.world.meshes[0], first.world.meshes[0])
        assert.ok(result.cost.calls.some((c) => c.use === 'face.extrude@1' && c.action === 'evaluate'))
      }
      if (i === 4) assert.equal(result.cost.meshes.length, asset === 'B04' ? 2 : 1)
    }
    if (asset === 'B05') {
      assert.equal(problem(session(initial, 6, { cockpitX: 9.75 })).code, 'model.interference')
      assert.deepEqual(value(session(initial, 6)).cost.meshes, [])
    }
  })
test('unchanged selections get a new owner, failed branches never replace the last good inputs', () => {
  const plan = value(compileModelSource(armorSource('query')))
  const start = value(evaluateModelCandidate(plan))
  const again = value(start.next(value(compileModelSource(plan.source, undefined, 1))))
  const old = start.model.selections[0].selection,
    fresh = again.model.selections[0].selection
  assert.equal(old.owner.solid, fresh.owner.solid)
  assert.equal(problem(selectedFace(fresh.owner, old)).code, 'model.selectionOwner')
  assert.equal(value(selectedFace(fresh.owner, fresh)), fresh.faces[0])
  const other = value(start.next(value(compileModelSource(armorSource('query', 8)))))
  assert.notEqual(other.model.parts[0].solid, old.owner.solid)
})
test('a frozen wrapper with mutable vertex data cannot bypass validation', () => {
  const draw = openModelMaterializer()
  const solid = Object.freeze(structuredClone(boxSolid('box', [1, 1, 1])))
  const part = {
    ...value(evaluateModelCandidate(value(compileModelSource(armorSource('query'))))).model.parts[0],
    solid,
  }
  value(draw([part], 0).result)
  ;(solid.vertices[0] as unknown as number[])[0] = NaN
  assert.equal(draw([part], 1).result.ok, false)
})
