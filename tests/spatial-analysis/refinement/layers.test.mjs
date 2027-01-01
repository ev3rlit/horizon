import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  bakeMaterial,
  materialPrimitives,
  materialSpatialTile,
  restoreMaterialGraph,
} from '@everlight/rendering/material'
import { assemble } from '../../../scripts/composable-learning/material.mjs'
import { assembleLayers, inspectLayer, layers } from '../../../scripts/composable-learning/layers.mjs'

const ref = (ref, port = 'value') => ({ ref, port })
const shape = {
  compose: [{ use: 'stripes@1', options: { as: 'bands', sizeM: 0.125, angle: 0, share: 0.5 } }],
  relief: ref('bands', 'mask'),
}
const fine = {
  compose: [{ use: 'noise@1', options: { as: 'detail', sizeM: 0.04, octaves: 2 } }],
  displace: { amount: ref('detail'), amplitudeM: 0.0005 },
}
const gated = {
  compose: [
    {
      use: 'combine@1',
      options: { as: 'mask', op: 'multiply', left: shape.relief, right: ref('detail') },
    },
  ],
  displace: { amount: ref('mask'), amplitudeM: 0.0001 },
}
const pigment = {
  use: 'pigment@1',
  options: { as: 'tint', dark: [0, 0, 0], light: [1, 0.5, 0.25], mask: ref('mask') },
}
const coat = { compose: [pigment], color: ref('tint'), roughness: ref('mask'), depthM: 0.01 }
const grid = { width: 32, height: 32, extentM: [0.5, 0.5] }
const host = { functions: materialPrimitives, environment: { 'room@1': '1', 'finish@1': '1' } }
const finish = (bundle) => bundle.graph.source.program.compose.find((c) => c.use === 'finish@1').options
function sample(bundle) {
  const copy = JSON.parse(JSON.stringify(bundle))
  const { valid, plan } = restoreMaterialGraph(copy, host, bundle.digest).read()
  assert.ok(valid)
  assert.ok(plan.steps.every((n) => n.reads.length === 0 && n.op !== 'imageMask'))
  const tile = bakeMaterial(plan.surface, grid)
  return materialSpatialTile(tile, grid.extentM, bundle.digest, 'valid').samples
}
const differs = (a, b) => a.some((v, i) => Math.abs(v - b[i]) > 1e-6)

test('empty stack preserves original bundles and the discovery examples compose', () => {
  assert.deepEqual(assembleLayers(shape, null, [], 7), assemble(shape, null, 7))
  assert.deepEqual(Object.keys(inspectLayer()), ['displace@1', 'calibrate@1'])
  assert.throws(() => inspectLayer('imageMask@1'))
  const displace = inspectLayer('displace@1').exampleOptions
  const calibrate = inspectLayer('calibrate@1').exampleOptions
  const result = assembleLayers(shape, null, [{ compose: fine.compose, displace, calibrate }], 7)
  const calls = finish(result).body.compose
  assert.equal(calls.at(-1).use, 'calibrate@1')
  assert.equal(calls.at(-2).use, 'displace@1')
  assert.deepEqual(calls.at(-1).options.from, ref(calls.at(-2).options.as))
  assert.deepEqual(finish(result).out, ref(calls.at(-1).options.as))
  sample(result)
  const renamed = structuredClone(shape)
  renamed.compose[0].options.as = renamed.relief.ref = 'displace.0'
  assert.deepEqual(
    sample(assembleLayers(renamed, null, [fine], 7)),
    sample(assembleLayers(shape, null, [fine], 7)),
  )
})

test('native replay preserves the relief prefix and shares fields across heights, pigment and roughness', () => {
  const request = [shape, coat, [fine, gated], 7]
  const snapshot = structuredClone(request)
  const bundle = assembleLayers(...request)
  assert.deepEqual(request, snapshot)
  const prefix = finish(assemble(shape, null, 7)).body.compose.slice(0, -1)
  const calls = finish(bundle).body.compose
  assert.deepEqual(calls.slice(0, prefix.length), prefix)
  assert.equal(calls[1].options.seed, 7)
  assert.deepEqual(calls.find((c) => c.use === 'surface@1').options.relief, shape.relief)
  const one = sample(assembleLayers(shape, null, [fine], 7))
  const both = sample(bundle)
  assert.deepEqual(both, sample(assembleLayers(...request)))
  assert.ok(differs(both.normal, one.normal))
  assert.ok(differs(both.heightM, one.heightM))
  assert.ok(differs(both.heightM, sample(assembleLayers(shape, coat, [fine, gated], 8)).heightM))
  for (const [i, mask] of both.roughness.entries()) {
    assert.ok(Math.abs(both.color[3 * i] - mask) < 1e-6)
    const expected = one.heightM[i] + (2 * mask - 1) * gated.displace.amplitudeM
    assert.ok(Math.abs(both.heightM[i] - expected) < 1e-7)
  }
  const changed = sample(assembleLayers(shape, { ...coat, roughness: shape.relief }, [fine, gated], 7))
  assert.ok(differs(both.roughness, changed.roughness))
  assert.deepEqual(both.color, changed.color)
  assert.deepEqual(both.heightM, changed.heightM)
  const altered = structuredClone(bundle)
  finish(altered).body.compose.at(-1).options.amplitudeM *= 2
  assert.throws(() => sample(altered))
})

test('compact calibration can correlate roughness with height without changing geometry', () => {
  const { fit } = inspectLayer('calibrate@1').exampleOptions
  fit.luminance = [
    [0, 0],
    [1, 0.8],
  ]
  const calibrate = { fit, response: { scale: 1, slope: -0.4, bias: 0.2 } }
  const before = sample(assembleLayers(shape, null, [fine], 7))
  const after = sample(assembleLayers(shape, null, [fine, { compose: [], calibrate }], 7))
  assert.deepEqual(after.heightM, before.heightM)
  assert.deepEqual(after.normal, before.normal)
  assert.ok(differs(after.color, before.color))
  assert.ok(differs(after.roughness, before.roughness))
  const high = after.heightM.findIndex((v) => v > 0)
  const low = after.heightM.findIndex((v) => v < 0)
  assert.ok(after.roughness[high] < after.roughness[low])
})

test('refinement rejects empty, oversized, opaque, reseeded or unlinked declarations', () => {
  const { displace, compose } = fine
  const { fit } = inspectLayer('calibrate@1').exampleOptions
  const node = compose[0]
  const invalid = [
    [{ compose: [] }],
    Array(9).fill(fine),
    [{ compose: Array(9).fill(node) }],
    [{ compose: [{ ...node, use: 'imageMask@1' }], displace }],
    [{ compose: [{ ...node, options: { ...node.options, seed: 11 } }], displace }],
    [{ compose: [{ ...node, options: { ...node.options, callback: () => 1 } }], displace }],
    [{ compose }],
    [gated, fine],
    [{ compose: [], displace }, fine],
    [fine, fine],
    [{ compose, displace: { ...displace, gain: 0 } }],
    [{ compose, displace: { ...displace, from: ref('base') } }],
    [{ compose, displace: { ...displace, amount: ref('detail', 'missing') } }],
    [fine, gated, { compose: [pigment], displace: { ...displace, amount: ref('tint') } }],
    [{ compose: [], calibrate: { fit: { ...fit, luminance: Array(18).fill([0, 0]) } } }],
    [
      {
        compose: [],
        calibrate: {
          fit: {
            ...fit,
            roughness: [
              [0, 1],
              [1, 0],
            ],
          },
        },
      },
    ],
  ]
  for (const [index, stack] of invalid.entries()) {
    assert.throws(() => assembleLayers(shape, null, stack, 7), 'invalid declaration ' + index)
  }
  assert.ok(layers.safeParse([fine, gated]).success)
})
