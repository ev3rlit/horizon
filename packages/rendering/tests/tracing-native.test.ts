import assert from 'node:assert/strict'
import test from 'node:test'
import { render } from '@everlight/rendering'
import * as tracing from '@everlight/rendering/tracing'
import * as offline from '@everlight/rendering/offline'
import { screenGraph } from '../src/tracing/execution'
import { residentSize } from '../src/tracing/resident'
import { createRecordingDevice } from '../src/device/recording'

test('native sensor checks both edges, active area and requested orientation independently', () => {
  const wide = tracing.nativeSize(2582, 1080)
  const portrait = tracing.nativeSize(1080, 1920)
  assert(Object.isFrozen(wide))
  tracing.verifyGrid(portrait, ...portrait, 'presentation')
  for (const [w, h] of [
    [1919, 1800],
    [1079, 4096],
    [1920, 1079],
    [1920.5, 1080],
    [Infinity, 1080],
    [1920, NaN],
    [2 ** 48, 1080],
  ]) {
    assert.throws(() => tracing.nativeSize(w, h), /1920/)
  }
  for (const [w, h] of [
    [1920, 1080],
    [1080, 2582],
    [2584, 1080],
    [1280, 720],
  ])
    assert.throws(() => tracing.verifyGrid(wide, w, h, 'film'), /active grid/)
})

const live = tracing.interactive()
const extensions = render.compose(
  tracing.reservoir({ layer: 'direct' }),
  tracing.reservoir({ layer: 'indirect' }),
  tracing.nativeResolve(),
)
const combined = render.define('full', live, render.override(tracing.rasterPrimary()), extensions)
test('full-sensor options compose, restore separately and leave the estimator editable', () => {
  const result = tracing.readPolicy(render.parse(render.serialize(combined)))
  assert(result.hybrid && result.reuseDirect && result.reuseIndirect && result.nativeResolve)
  const reverted = render.define(
    'revert',
    combined,
    render.override(offline.rayVisibility()),
    ...['output.reuseDirect', 'output.reuseIndirect', 'output.nativeResolve'].map((id) =>
      render.remove(id, 'feature'),
    ),
  )
  assert.deepEqual(tracing.readPolicy(reverted), tracing.readPolicy(live))
  assert.throws(() => tracing.readPolicy(render.define('invalid', tracing.path(256), extensions)))
  assert.throws(() =>
    tracing.readPolicy(render.define('invalid', live, tracing.nativeResolve({ scale: 2 }))),
  )
  assert.throws(() => tracing.reservoir({ layer: 'bogus' as 'indirect' }))
})
test('full-grid visibility, resampling, history and presentation compile without readback', () => {
  for (const compute of [false, true]) {
    const policy = tracing.readPolicy(compute ? combined : live)
    const device = createRecordingDevice({ compute })
    const graph = screenGraph(policy, compute ? 'webgpu' : 'webgl2', [1280, 1920])
    const info = render.inspect(
      render.compile(render.parse(render.serialize(graph)), device.capabilities),
    )
    const passes = info.passes.map((p) => p.id)
    assert(passes.includes('trace.display'))
    assert(!passes.some((n) => n.startsWith('trace.read')))
    assert.equal(passes.includes('trace.raster'), compute)
    assert.equal(passes.includes('trace.stabilize'), compute)
    const transport = info.passes.find((p) => p.id === 'trace.transport')!
    assert.equal(transport.reads.filter((r) => r.previous).length, compute ? 2 : 0)
    assert.equal(passes.filter((p) => p.startsWith('trace.spatial')).length, policy.iterations)
  }
})
test('storage shortfalls fail at the requested native grid instead of negotiating a smaller size', () => {
  const limits = {
    maxStorageBufferBindingSize: 256 * 2 ** 20,
    maxBufferSize: 256 * 2 ** 20,
    maxTextureDimension2D: 4096,
    maxComputeWorkgroupsPerDimension: 65535,
    maxStorageBuffersPerShaderStage: 8,
  } as GPUSupportedLimits
  const policy = tracing.readPolicy(combined)
  assert.equal(residentSize(2582, 1080, policy, limits), 2582 * 1080 * 64)
  assert.throws(() => residentSize(3840, 2160, policy, limits), /3840/)
  assert.throws(() =>
    residentSize(2582, 1080, policy, { ...limits, maxStorageBuffersPerShaderStage: 5 }),
  )
})
