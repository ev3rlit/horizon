import test from 'node:test'
import assert from 'node:assert/strict'
import { render } from '@everlight/rendering'
import { createRecordingDevice } from '@everlight/rendering/device'
import { withFarScene } from '@everlight/rendering/host'
import { demos } from '../demos/gallery'
import { publication } from '../demos/scene'
import { camera, foundation } from './frame'
import { comparison } from './comparison'

const replacements = [
  ['far.group.crags', 'errorPx', 0.5],
  ['far.voxel.veins', 'directions', 16],
  ['far.impostor.pillars', 'layers', 1],
  ['far.clipmap.scree', 'levels', 3],
  ['far.sampling.field', 'seed', 1024],
  ['far.coverage.edges', 'mode', 'stochastic'],
  ['far.appearance.basalt', 'normals', 'length'],
] as const

function coast() {
  const demo = demos.find((d) => d.id === 1)!
  return publication()(demo.create()({ time: 0, dt: 0, keys: new Set() }))
}

for (const [title, region, open] of [
  ['D01', 1, coast],
  ['valley', 0, () => ({ document: foundation(), camera })],
] as const)
  for (const compute of [true, false])
    test('W6 compose and restore seven roles in ' + title + ' compute=' + compute, () => {
      const { document, camera } = open()
      const material = document.materials.find((m) => m.id === 'standard') ?? document.materials[0]
      const local = document.features.some((f) => f.id === 'resolve.temporal')
      const inputs = comparison(camera, material.id, region, local)
      const base = withFarScene(document, inputs)
      const device = createRecordingDevice({ compute })
      try {
        const compile = (doc: typeof base) => {
          const copy = render.parse(render.serialize(doc))
          assert.equal(render.hash(copy), render.hash(doc))
          const plan = render.compile(copy, device.capabilities, inputs.execution)
          assert.equal(plan.work?.policy.resolution, 'native')
          assert.equal(plan.far?.roles.length, 8)
          return plan
        }
        const original = compile(base)
        const baseline = render.hash(base)
        for (const [id, key, value] of replacements) {
          const initial = inputs.features.find((f) => f.id === id)!
          const edit = render.withParameters(initial, { [key]: value })
          const changed = compile(render.define(base.id, base, render.override(edit)))
          assert.notEqual(changed.hash, original.hash, id)
          assert.notEqual(render.hash(changed.document), baseline, id)
          const index = changed.far!.roles.find((r) => r.id === id)!.featureIndex
          assert.equal(changed.document.features[index].parameters[key].value, value, id)
          assert.deepEqual(
            changed.document.features.filter((f) => f.id !== id),
            original.document.features.filter((f) => f.id !== id),
            id,
          )
          const restored = compile(render.define(base.id, changed.document, render.override(initial)))
          assert.equal(render.hash(restored.document), baseline, id)
          assert.equal(restored.hash, original.hash, id)
          assert.deepEqual(restored.far, original.far, id)
        }
        assert.equal(render.hash(base), baseline)
      } finally {
        device.dispose()
      }
    })
