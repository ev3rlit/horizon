import test from 'node:test'
import assert from 'node:assert/strict'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring.js'
import { modelWorld } from '../packages/rendering/src/host/index.js'
import {
  openModelSession,
  openModelDocument,
  openModelSource,
  workshopV3,
  type ModelFrame,
} from '../packages/engine/src/modeling/index.js'
import {
  openPlant,
  plantAssets,
  plantSource,
  posePlant,
} from '../examples/procedural-modeling/p4-plant.js'
import { plantReplay } from '../examples/procedural-modeling/p4-plant-replay.js'
import { value, problem } from './support/operation.js'

const { model, assets, source } = openPlant()
const expected = [
  [730, 372],
  [711, 350],
  [687, 335],
]
const observations = plantReplay(model)

test('P4-E: three poses retain binds and editable keys while sockets, projected points and geometry follow the wind', () => {
  assert.deepEqual(
    observations.map((o) => o.pixel),
    expected,
  )
  assert.equal(model.volumeReports!.length, 1)
  assert.equal(model.volumeReports![0].samples, 17 ** 3)
  for (const row of observations) {
    assert.equal(row.deformedPrototypes, 3)
    assert.equal(row.retainedBinds, 3)
    assert.equal(row.retainedWeights, 3)
    assert.equal(row.edit, 0)
    assert.deepEqual(row.hit.face, ['leaf', 'face', 'abc'])
    assert.equal(row.hit.part, 'movingLeaf')
    assert.ok(row.leafGap < 1e-9)
    assert.ok(row.fruitGap < 1e-9)
    const angle = (row.tick * Math.PI) / 12
    const centre = row.bounds.movingFruit.min.map((v, i) => (v + row.bounds.movingFruit.max[i]) / 2)
    assert.ok(
      Math.hypot(
        centre[0] + 1.125 * Math.sin(angle),
        centre[1] - 1 - 1.125 * Math.cos(angle),
        centre[2],
      ) < 1e-9,
    )
  }
  const a = posePlant(model, 1, 0),
    b = posePlant(model, 1, 2)
  assert.notEqual(a.artifact.meshes[0].id, b.artifact.meshes[0].id)
  assert.notDeepEqual(a.bounds.movingLeaf, b.bounds.movingLeaf)
  assert.deepEqual(a.bounds.movingLeaf, observations[0].bounds.movingLeaf)
})

test('P4-E: two different stems at the same document revision, tick and speed retain both meshes in one world', () => {
  const flat = openPlant([0, 0, 0]).model
  const stem = (owner: typeof model) =>
    posePlant(owner, 1).artifact.instances.find((i) => i.part === 'movingStem')!
  const a = stem(model)
  const b = stem(flat)
  assert.equal(stem(model).mesh.id, a.mesh.id)
  assert.notDeepEqual(a.mesh.positions, b.mesh.positions)
  const world = modelWorld({
    revision: 1,
    losses: [],
    meshes: [a.mesh, b.mesh],
    instances: [
      { ...a, id: 'left' },
      { ...b, id: 'right' },
    ],
  })
  assert.equal(world.meshes.length, 2)
  for (const [i, original] of [a, b].entries()) {
    const actual = world.meshes.find((m) => m.id === world.instances[i].mesh)!
    assert.deepEqual(actual.positions, original.mesh.positions)
  }
})

test('P4-E: JSON and YAML restore all poses and keys. An independent edit and undo preserve the untouched scene', () => {
  const original = posePlant(model, 2)
  const positions = original.artifact.meshes[0].positions.slice()
  for (const format of ['json', 'yaml'] as const) {
    const text = value(declarationWriter(format)(source))
    assert.doesNotMatch(text, /positions|rotations|vertexKeys|normals/)
    const doc = value(declarationSource(text, format).read())
    const other = value(openModelSession(doc, workshopV3, 4, assets))
    try {
      assert.deepEqual(plantReplay(other.read()), observations)
      const request = {
        document: 'plant',
        revision: 0,
        call: 'sculpted',
        field: 'delta',
        value: [0, 0, 0],
      }
      const unedited = value(other.edit(request))
      assert.deepEqual(unedited.parts[0].solid.vertices, assets.shapes!.stemShape.solid.vertices)
      const restored = value(other.undo(1))
      assert.deepEqual(restored.plan.source, source)
      assert.deepEqual(restored.parts[0].solid, model.parts[0].solid)
      const changed = value(other.edit({ ...request, revision: 2, value: [0.02, 0, 0] }))
      assert.notDeepEqual(changed.parts[0].solid.vertices, model.parts[0].solid.vertices)
      assert.deepEqual(changed.parts[0].solid.vertexKeys, model.parts[0].solid.vertexKeys)
      assert.deepEqual(changed.parts[1].solid, model.parts[1].solid)
      assert.equal(original.revision, 0)
      assert.deepEqual(original.artifact.meshes[0].positions, positions)
      assert.equal(other.edit({ ...request, revision: 3, field: 'radius', value: 0 }).ok, false)
      assert.equal(other.read(), changed)
    } finally {
      other.dispose()
    }
  }
})

test('P4-E: reject stale fruit keys across grids and explicitly rebind the new surface', () => {
  const coarse = plantSource(undefined, 8)
  const stale = {
    ...assets,
    weights: { ...assets.weights, fruitWeights8: assets.weights!.fruitWeights16 },
  }
  const error = problem(openModelSource(coarse, workshopV3, 0, stale))
  assert.equal(error.code, 'model.missing')
  assert.deepEqual(error.path.slice(0, 5), ['program', 'compose', 9, 'options', 'weights'])
  const rebound = value(openModelSource(coarse, workshopV3, 0, plantAssets(8)))
  assert.notDeepEqual(rebound.parts[2].solid.vertexKeys![0], model.parts[2].solid.vertexKeys![0])
  assert.equal(posePlant(rebound, 2).deformedPrototypes, 3)
})

test('P4-E: publish the pose and its selection together, reject an older tick and retain the last accepted frame on failure', async () => {
  const document = value(
    openModelDocument(source, {
      scope: { id: 'garden', generation: 3 },
      definitions: workshopV3,
      assets,
    }),
  )
  let released = 0,
    prior: ModelFrame | undefined
  const hit = { revision: 0, instance: 'draw1', triangle: 0 }
  try {
    for (const tick of [0, 1, 2]) {
      const frame = value(
        await document.present({
          view: 'garden',
          device: 1,
          tick,
          async submit(accepted) {
            return {
              value: posePlant(accepted, tick, tick, accepted.plan.revision).artifact,
              confirmed: Promise.resolve(10 + tick),
              release() {
                released++
              },
            }
          },
        }),
      )
      assert.equal(frame.tick, tick)
      assert.deepEqual(value(document.pick(frame, hit)).face, ['leaf', 'face', 'abc'])
      if (prior) assert.equal(problem(document.pick(prior, hit)).code, 'model.staleDisplay')
      prior = frame
    }
    assert.equal(
      (
        await document.present({
          view: 'garden',
          device: 1,
          tick: 3,
          async submit() {
            throw new Error('unavailable')
          },
        })
      ).ok,
      false,
    )
    assert.equal(document.read().view, prior)
    assert.equal(value(document.pick(prior!, hit)).part, 'movingLeaf')
    assert.equal(document.read().model.plan.revision, 0)
    assert.equal(released, 2)
  } finally {
    document.dispose()
  }
  assert.equal(released, 3)
})
