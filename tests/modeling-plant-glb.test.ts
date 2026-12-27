import test from 'node:test'
import assert from 'node:assert/strict'
import { openPlant, posePlant } from '../examples/procedural-modeling/p4-plant.js'
import { exportPlantFrame } from '../examples/procedural-modeling/p4-plant-glb.js'
import { loadModelGltf } from '../packages/rendering/src/host/index.js'
import { value, problem } from './support/operation.js'

test('P4-E: the static plant file contains the chosen pose and reports rig, weights and brush losses separately', async () => {
  const { model } = openPlant()
  const allowed = [
    'calls',
    'history',
    'selection',
    'polygons',
    'corners',
    'role',
    'attachment',
    'rig',
    'weights',
    'sculpt',
    'upstream',
  ] as const
  const posed = posePlant(model, 2)
  const { bytes, report } = value(exportPlantFrame(model, 2, allowed))
  assert.equal(report.time, 2 / 60)
  assert.equal(report.sourceRevision, 0)
  assert.equal(report.outputRevision, 2)
  const imported = value(await loadModelGltf(bytes, { revision: 2 }))
  assert.equal(imported.artifact.instances.length, 3)
  for (const [index, draw] of imported.artifact.instances.entries()) {
    const original = posed.artifact.instances[index]
    assert.equal(draw.part, 'gltf/node/' + index + '/0')
    assert.deepEqual(draw.mesh.positions, original.mesh.positions)
    assert.deepEqual(draw.mesh.indices, original.mesh.indices)
    assert.notDeepEqual(draw.mesh.faces[0], original.mesh.faces[0])
  }
  for (const item of ['rig', 'weights', 'sculpt'] as const) {
    const losses = report.losses.filter((l) => l.item === item)
    assert.equal(losses.length, item === 'sculpt' ? 1 : 3)
    assert.ok(
      losses.every((l) => l.path[0] === 'plant' && l.path[1] && l.replacement === 'posed vertices'),
    )
    const denied = problem(
      exportPlantFrame(
        model,
        2,
        allowed.filter((i) => i !== item),
      ),
    )
    assert.equal(denied.code, 'render.glbRequired')
    assert.equal(denied.context.item, item)
  }
})
