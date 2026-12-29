import assert from 'node:assert/strict'
import test from 'node:test'
import {
  bakeMaterial,
  createMaterialGraph,
  field,
  layer,
  materialSource,
  point,
  surface,
} from '@everlight/rendering/material'
import {
  functions,
  functionPalette,
  familySource,
  spall,
} from '../../../examples/rendering/materials/recipes'
import { rust } from '../../../examples/rendering/materials/metal'
import { materialTool } from '../../../examples/rendering/materials/tool'
import { materialSuggestion } from '../src/MaterialReview'
import wall from '../../../docs/features/procedural-material/verification/wall.source.json'
import type { Result } from '../../engine/src/result'

const config = { functions, palette: functionPalette }
const grid = { width: 8, height: 8, extentM: [0.28, 0.28] as const, inputs: { 'weather.rain': 0 } }
function value<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

test('a winter proposal changes pixels only after approval, remains editable and undoes in one step', () => {
  const graph = createMaterialGraph({ ...config, source: wall })
  const base = graph.read()
  const original = value(graph.inspect(base.out!.ref, base.out?.port, grid))
  const proposal = materialSuggestion(base, 'winter', 0.7)
  const review = value(graph.review(JSON.parse(JSON.stringify(proposal))))
  assert.equal(graph.read(), base)
  assert.equal(review.after.valid, true)
  assert.deepEqual(review.after.diff.added, ['snowfall', 'snowMask', 'snow', 'winter'])
  const applied = value(graph.apply(proposal.commands, proposal.baseDigest))
  assert.equal(applied.digest, review.after.digest)
  assert.notDeepEqual(value(graph.inspect('winter', undefined, grid)), original)
  assert.equal(value(graph.undo()).digest, base.digest)
  assert.equal(value(graph.redo()).digest, applied.digest)
  assert.ok(value(graph.apply({ op: 'set', as: 'snow', input: 'roughness', value: 0.4 })).valid)
  assert.equal(graph.review(proposal).ok, false)
})
test('rust expands to the original corrosion stack, extracts MyRust and imports on another surface', async () => {
  const graph = createMaterialGraph({ ...config, source: familySource('rust', 31) })
  assert.ok(graph.catalog('rust@1')[0].expandable)
  assert.equal(graph.catalog('rust@1')[0].definition?.use, 'rust@1')
  const base = value(graph.inspect('base', undefined, grid))
  const brushed = value(
    materialSource({ functions }).resolve(familySource('brushed', 31).program.compose[1].options),
  )
  const reference = surface.layers(
    rust({ seed: 31, at: point.world() }),
    layer(brushed.surface, field.invert(spall(31, 1))),
  )
  assert.deepEqual(base, bakeMaterial(reference, grid))
  const unfolded = value(graph.apply({ op: 'inline', as: 'base' }))
  assert.ok(unfolded.calls.some((c) => c.use === 'gradient@1'))
  assert.deepEqual(value(graph.inspect(unfolded.out!.ref, undefined, grid)), base)
  const changed = value(graph.apply({ op: 'set', as: 'corrosion', input: 'roughness', value: 0.6 }))
  assert.deepEqual(changed.issues, [])
  const named = value(
    graph.apply({
      op: 'extract',
      as: 'patina',
      use: 'MyRust@1',
      calls: changed.calls.map((c) => c.options.as),
      inputs: { depth: { call: 'corrosion', input: 'depthM', min: 0, max: 0.01, unit: 'm' } },
    }),
  )
  assert.equal(named.valid, true)
  const wood = createMaterialGraph({ ...config, source: familySource('wood') })
  value(
    wood.apply([
      { op: 'define', definition: named.definitions[0] },
      { op: 'add', as: 'rusty', use: 'MyRust@1', options: { depth: 0.004 } },
      {
        op: 'add',
        use: 'coat@1',
        as: 'mix',
        options: { base: { ref: 'base' }, top: { ref: 'rusty' }, share: 0.7 },
      },
      { op: 'output', as: 'mix' },
    ]),
  )
  assert.ok(wood.read().valid)
  const exported = value(
    await materialTool({
      action: 'export',
      format: 'json',
      source: wood.save(),
      finish: 'wood',
      call: [],
    }),
  )
  const reopened = createMaterialGraph({ ...config, source: new TextDecoder().decode(exported.bytes) })
  assert.equal(reopened.read().digest, wood.read().digest)
  assert.deepEqual(
    value(reopened.inspect('mix', undefined, grid)),
    value(wood.inspect('mix', undefined, grid)),
  )
})
