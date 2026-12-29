import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRecordingDevice } from '../src/backend'
import {
  materialViewDemand,
  materialDetailWindow,
  planMaterialView,
  field,
  surface,
  createGraphEvaluator,
  bakeMaterial,
  materialPrimitives,
  materialSource,
} from '../src/features/material'

const far = { uv: [0, 0, 1, 1], pixels: [72, 64] } as const
const near = { uv: [0.25, 0.25, 0.5, 0.5], pixels: [500, 480] } as const
test('projected charts keep a fallback and merge matching addresses from several instances', () => {
  const coarse = materialViewDemand([far])
  assert.equal(coarse.resolution, 128)
  assert.deepEqual(coarse.pages, [])
  const scene = materialViewDemand([near, near, far])
  assert.equal(scene.resolution, 2048)
  assert.equal(scene.visiblePixels, 500 * 480 * 2 + 72 * 64)
  assert.equal(scene.pages.length, 16)
  assert.ok(scene.pages.every((p) => p.mip === 2 && p.x >= 4 && p.x < 8 && p.y >= 4 && p.y < 8))
  assert.equal(
    scene.pages.reduce((a, p) => a + p.coverage, 0),
    500 * 480 * 2,
  )
  assert.equal(materialViewDemand([near], { density: 2 }).resolution, 4096)
  assert.equal(materialViewDemand([near], { maximum: 512 }).resolution, 512)
  assert.throws(() => materialViewDemand([]))
  assert.throws(() => materialViewDemand([near], { maximum: 1536 }))
  assert.throws(() => materialViewDemand([near], { density: Infinity }))
  assert.throws(() => materialViewDemand([{ ...near, pixels: [NaN, 100] }]))
  assert.throws(() => materialViewDemand([{ ...near, uv: [0.5, 0.5, 0.5, 0.7] }]))
})

test('a stable central detail window snaps only by a half-page, including at chart edges', () => {
  const inspect = (u: number, v: number, pixels = 5200) =>
    materialDetailWindow({ center: [u, v], pixelsPerTile: [pixels, pixels], base: 2048 })
  assert.equal(inspect(0.5, 0.5, 2048), null)
  assert.deepEqual(inspect(0.5, 0.5), {
    resolution: 8192,
    region: { x: 3840, y: 3840, width: 512, height: 512 },
  })
  assert.deepEqual(inspect(0.501, 0.5), inspect(0.5, 0.5))
  assert.equal(inspect(0.52, 0.5)!.region.x, 4096)
  assert.deepEqual(inspect(0, 1, 2049), {
    resolution: 4096,
    region: { x: 0, y: 3584, width: 512, height: 512 },
  })
  assert.throws(() => inspect(1.01, 0.3))
})

test('footprint and height precision respect the shared budget and live inputs on both profiles', () => {
  const base = surface.of({ relief: field.add(0.5, field.coordinate('x')), depth: 0.00002 })
  const wet = surface.wet(base, field.input('weather.rain'))
  for (const compute of [true, false]) {
    const request = {
      capabilities: createRecordingDevice({ compute }).capabilities,
      mode: 'auto',
      extentM: [1.15, 1.15],
      frames: 120,
      budgetBytes: 64 * 1024 * 1024,
      views: [far],
      measuredMs: { baked: 2, hybrid: 3, direct: 10 },
    } as const
    const small = planMaterialView('plaster', base, request)
    assert.equal(small.selected, 'baked')
    assert.equal(small.precision, 'half')
    assert.equal(small.samples, 1)
    const limit = { measuredHalfErrorM: 0.00001, maximumErrorM: 0.00001 }
    const high = planMaterialView('plaster', wet, {
      ...request,
      maximum: 1024,
      views: [near],
      heightCheck: limit,
    })
    assert.throws(() =>
      planMaterialView('plaster', wet, {
        ...request,
        views: [near],
        heightCheck: limit,
        precision: 'half',
      }),
    )
    assert.equal(high.precision, 'full')
    assert.equal(high.samples, 4)
    assert.equal(high.selected, 'hybrid')
    assert.equal(
      planMaterialView('plaster', wet, { ...request, views: [near], heightCheck: limit }).selected,
      'direct',
    )
    assert.throws(() => planMaterialView('plaster', wet, { ...request, mode: 'baked' }))
    assert.throws(() =>
      planMaterialView('plaster', wet, {
        ...request,
        mode: 'hybrid',
        views: [near],
        heightCheck: limit,
      }),
    )
  }
})

const library = materialSource({ functions: materialPrimitives })
function calibrated(luma: number, roughness: number) {
  const result = library.resolve({
    id: 'paint',
    body: {
      version: 1,
      compose: [
        { use: 'input@1', options: { as: 'mask', input: 'weather.rain' } },
        { use: 'surface@1', options: { as: 'base', color: [luma, 0.3, 0.4], roughness } },
        {
          use: 'displace@1',
          options: { as: 'chip', amount: { ref: 'mask' }, from: { ref: 'base' }, amplitudeM: 0.003 },
        },
        {
          use: 'calibrate@1',
          options: {
            as: 'final',
            from: { ref: 'chip' },
            fit: {
              luminance: [
                [0, 0],
                [0.25, 0.2],
                [1, 0.91],
              ],
              roughness: [
                [0, 0.12],
                [0.4, 0.43],
                [1, 0.9],
              ],
              saturation: 0.8,
              gains: [1, 0.95, 0.93],
            },
            response: { scale: 0.7, slope: 0.1, bias: 0.1 },
          },
        },
      ],
    },
    out: { ref: 'final' },
  })
  assert.ok(result.ok)
  return result.value
}
test('projected relief reaches finish gloss and incremental previews match fresh bakes for every edit', () => {
  const first = calibrated(0.2, 0.4)
  const mask = first.steps.find((s) => s.op === 'input')!
  assert.deepEqual([...mask.channels].sort(), ['height', 'roughness', 'slope'])
  assert.deepEqual(first.steps.find((s) => s.op === 'relief')!.channels, ['roughness'])
  const evaluator = createGraphEvaluator()
  for (const [luma, gloss, rain] of [
    [0.2, 0.4, 0.1],
    [0.2, 0.5, 0.1],
    [0.3, 0.5, 0.1],
    [0.3, 0.5, 0.8],
    [0.2, 0.4, 0.1],
  ]) {
    const plan = calibrated(luma, gloss)
    const grid = { width: 10, height: 9, extentM: [0.3, 0.2], inputs: { 'weather.rain': rain } } as const
    const changed = evaluator.sample(plan, grid)
    assert.deepEqual(changed, bakeMaterial(plan.surface, grid))
    assert.ok(evaluator.status().registers <= 65536)
    if (luma !== 0.2 || gloss !== 0.4) assert.ok(evaluator.status().reused > 0)
    changed.planes[0].fill(-1)
  }
})
