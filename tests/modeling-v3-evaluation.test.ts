import assert from 'node:assert/strict'
import { test } from 'node:test'
import { languageTools } from '../packages/engine/src/language/index.js'
import {
  openModelSource,
  workshopV3,
  materializeModel,
  editModelSource,
} from '../packages/engine/src/modeling/index.js'
import { value, problem } from './support/operation.js'
const compose = [
  { use: 'distance.sphere@1', options: { id: 'a', center: [0, 0, 0], radius: 1 } },
  { use: 'distance.sphere@1', options: { id: 'b', center: [1, 0, 0], radius: 1 } },
  { use: 'distance.combine@1', options: { id: 'mix', left: 'a', right: 'b', operation: 'union' } },
  {
    use: 'volume.sample@1',
    options: {
      id: 'grid',
      input: 'mix',
      origin: [-1.5, -1.5, -1.5],
      spacing: 0.25,
      count: [17, 13, 13],
      edge: 'reject',
    },
  },
  { use: 'volume.surface@1', options: { id: 'fruit', input: 'grid', method: 'tetra6', iso: 0 } },
  { use: 'part.place@1', options: { id: 'placed', input: 'fruit', position: [0, 2, 0] } },
]
const source = {
  kind: 'modeling.source',
  id: 'test',
  unit: 'm',
  angle: 'rad',
  version: 1,
  library: workshopV3.name,
  seed: 42,
  program: { version: 1, compose },
  outputs: ['placed'],
}
test('combine two spatial fields through the stored program, then edit, place and materialize', () => {
  const first = value(openModelSource(source, workshopV3))
  assert.equal(first.volumeReports?.[0].inputGuarantee, 'signOnly')
  assert.equal(first.parts[0].matrix[10], 2)
  const artifact = value(materializeModel(first.parts, 0))
  assert.deepEqual(artifact.meshes[0].faces, first.volumeReports?.[0].mapping.children)
  const next = value(
    editModelSource(
      first,
      { document: 'test', revision: 0, call: 'mix', field: 'operation', value: 'difference' },
      workshopV3,
    ),
  )
  assert.notDeepEqual(next.parts[0].solid.vertices, first.parts[0].solid.vertices)
  assert.equal(first.plan.revision, 0)
})
test('asset lookup is host-owned and diagnostics identify the source reference', () => {
  const doc = {
    ...source,
    program: {
      version: 1,
      compose: [{ use: 'part.asset@1', options: { id: 'placed', asset: 'plate', version: '1' } }],
    },
  }
  const e = problem(openModelSource(doc, workshopV3))
  assert.equal(e.code, 'model.missingAsset')
  assert.deepEqual(e.path, ['program', 'compose', 0, 'options', 'asset'])
})

test('model source diagnostics use the same built-in version and source paths as document review', () => {
  const tools = languageTools()
  function diagnose(document: unknown) {
    return tools.diagnostics({
      name: 'fruit.model.json',
      format: 'json',
      text: JSON.stringify(document),
    })
  }
  assert.deepEqual(diagnose(source), [])
  assert.deepEqual(diagnose({ ...source, library: 'workshop@99' })[0].path, ['library'])
  const missing = {
    ...source,
    program: {
      version: 1,
      compose: [{ use: 'part.asset@1', options: { id: 'placed', asset: 'plate', version: '1' } }],
    },
  }
  assert.deepEqual(diagnose(missing)[0].path, ['program', 'compose', 0, 'options', 'asset'])
})
