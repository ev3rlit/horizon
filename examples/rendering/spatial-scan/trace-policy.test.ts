import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '@everlight/rendering'
import * as offline from '@everlight/rendering/offline'
import * as tracing from '@everlight/rendering/tracing'
import { scanPolicy } from './sampling'
import { scanSizes, scanWebAPI } from './native'
import { scanLivePolicy, scanTracePolicy } from './trace-policy'

test('the editor and export keep the original scan sampling law when the film changes', () => {
  const cpu = scanPolicy(16, 2026)
  const review = scanTracePolicy(16, 2026)
  const production = render.define(
    'scan.final',
    review,
    render.override(offline.pathSamples({ spp: 256, seed: 2026 })),
  )
  assert.deepEqual(production.features, scanTracePolicy(256, 2026).features)
  assert.deepEqual(tracing.readPolicy(review).groups, offline.readPolicy(cpu).groups)
  assert.equal(offline.readPolicy(cpu).spp, 16)
  const interactive = tracing.interactive(review)
  for (const [doc, spp, frames] of [
    [interactive, 1, 8],
    [review, 16, undefined],
    [production, 256, undefined],
  ] as const) {
    const restored = tracing.readPolicy(render.parse(render.serialize(doc)))
    assert.equal(restored.spp, spp)
    assert.equal(restored.frames, frames)
    assert.equal(restored.seed, 2026)
    assert.equal(restored.iterations, 3)
    assert.deepEqual(restored.groups, offline.readPolicy(cpu).groups)
  }
})

test('scan stays at native size for all controls and does not mutate the production declaration', () => {
  assert.deepEqual(scanSizes, [
    [1280, 1920],
    [2582, 1080],
    [1400, 1960],
  ])
  const source = scanTracePolicy(256, 490)
  const bytes = render.serialize(source)
  for (let mask = 0; mask < 16; mask++) {
    const flags = [1, 2, 4, 8].map((n) => !!(mask & n))
    const [hybrid, direct, indirect, stabilize] = flags
    const doc = scanLivePolicy(source, { hybrid, direct, indirect, stabilize })
    const p = tracing.readPolicy(render.parse(render.serialize(doc)))
    assert.deepEqual([p.hybrid, p.reuseDirect, p.reuseIndirect, p.nativeResolve], flags)
    assert.equal(p.seed, 490)
    assert.equal(p.spp, 1)
    assert.equal(p.frames, 8)
  }
  assert.equal(render.serialize(source), bytes)
})

test('the web hosts never label a compute render as a native RT API', () => {
  for (const api of [null, 'webgpu', 'webgl2']) assert.equal(scanWebAPI(api), api)
  for (const api of ['metal', 'vulkan', 'dxr', 'unknown'])
    assert.throws(() => scanWebAPI(api), RangeError)
})
