import assert from 'node:assert/strict'
import test from 'node:test'
import { compileModelProject } from '../packages/engine/src/modeling/project-plan'
import { readModelProjectSync, type ProjectLimits } from '../packages/engine/src/modeling/project-source'
import { value } from './support/operation'

// A 2x2 patch, including its derivative halo, placed twice. Its logical cost
// remains the same when the second evaluation reuses the original buffers.
const op = (op: string, ...args: unknown[]) => ({ op, args })
const metre = { value: 1, unit: 'm' }
const x = op('math.multiply', metre, { local: 'u' })
const y = op('math.multiply', metre, { local: 'v' })
const point = op('vector.vec3', x, y, op('math.multiply', x, { local: 'u' }))
const sheet = { point, columns: 2, rows: 2, flipU: false }
const text = JSON.stringify({
  kind: 'modeling.project',
  id: 'wall',
  version: 1,
  library: 'workshop@4',
  seed: 1,
  lock: { vocabulary: 'modeling.standard@1', definitions: 'everlight.modeling/4', modules: {} },
  inputs: { offset: { type: 'length.mm', label: 'Gap', min: 0, default: 10, max: 100, step: 1 } },
  values: { offset: 10 },
  finishes: { paint: { binding: 'paint', version: 1 } },
  groups: [
    {
      id: 'skin',
      title: 'Twin panels',
      prototype: { emit: [{ id: 'face', role: 'paint', make: { sheet } }] },
      sites: [0, 1].map((i) => ({ site: ['wall' + i], unit: 'm', position: [i, 0, 0] })),
    },
  ],
})
const source = value(
  readModelProjectSync({ entry: 'project.json', files: [{ path: 'project.json', text }] }),
)
const bytes = 9 * 48 + 8 * 12
const limits: Partial<ProjectLimits> = {
  groups: 1,
  axis: 2,
  samples: 25,
  outputs: 1,
  instances: 2,
  vertices: 9,
  triangles: 8,
  placedTriangles: 16,
  workingBytes: bytes,
  bytes,
}

for (const [key, n] of Object.entries(limits)) {
  test('project resource ceiling includes the exact cost of ' + key, () => {
    for (const delta of [-1, 0, 1]) {
      const linked = compileModelProject(source, { [key]: n + delta })
      const result = linked.ok ? linked.value.evaluate(linked.value.defaults, false) : linked
      if (delta < 0) {
        assert.equal(result.ok, false, key)
        if (!result.ok) assert.equal(result.error.code, 'model.project.limit')
        continue
      }
      const plan = value(linked)
      const first = value(result)
      const again = value(plan.evaluate(plan.defaults, false, first))
      assert.equal(first.artifact.meshes.length, 1)
      assert.equal(again.artifact.instances.length, 2)
      assert.equal(first.artifact.meshes[0], again.artifact.meshes[0])
    }
  })
}
