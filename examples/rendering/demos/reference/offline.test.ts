import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer, sceneHost } from '@everlight/rendering/host'
import { freezeFrame, prepareTrace, output, realtime, pathTrace } from '@everlight/rendering/offline'
import { roomFrame } from './offline'

const expected = JSON.parse(
  readFileSync(
    new URL(
      '../../../../docs/features/rendering/offline-path-tracing/fixtures/02/d06.json',
      import.meta.url,
    ),
    'utf8',
  ),
) as { mask: number[]; index: number; variants: { id: 'red' | 'white' | 'closed'; triangles: number }[] }
const snapshot = (id: 'red' | 'white' | 'closed') =>
  freezeFrame(roomFrame(id), { time: 0, diffuse: true })
test('D06 uses exactly the same frame in raster submission and 1 spp film', async () => {
  const frame = snapshot('red')
  const preview = await output(frame, realtime())
  for (const compute of [false, true]) {
    const device = createRecordingDevice({ compute })
    const renderer = createRenderer({ device, modules: [sceneHost()] })
    try {
      const view = await renderer.view({ id: 'd06', ...preview.scene, size: frame.size })
      view.render({ time: preview.time, delta: 0 })
      assert.ok(device.commands.some((c) => c.kind === 'raster'))
      assert.ok(device.commands.some((c) => c.kind === 'present'))
    } finally {
      renderer.dispose()
      device.dispose()
    }
  }
  const result = await output(frame, pathTrace(1, 1306))
  assert.equal(result.sourceKey, preview.sourceKey)
  assert.equal(result.viewKey, preview.viewKey)
  assert.deepEqual(preview.scene.size, [128, 72])
  const { film } = result
  assert.ok(film.counts.every((c) => c === 1))
  assert.ok(film.radiance.every(Number.isFinite))
  assert.ok(film.direct.some((v) => v > 0))
  assert.ok(film.indirect.some((v) => v > 0))
  for (const pixel of expected.mask) {
    assert.equal(film.instance[pixel], expected.index)
    assert.ok(film.depth[pixel] > 0)
  }
})
test('D06 changing the wall preserves central hits; closing the opening blocks the source', () => {
  const keys = new Set<string>()
  let depths: number[] | undefined
  for (const { id, triangles } of expected.variants) {
    const frame = snapshot(id)
    keys.add(frame.sourceKey)
    const trace = prepareTrace(frame, pathTrace(1, 1306))
    assert.equal(trace.triangles, triangles + 2)
    const values = expected.mask.map((i) => {
      const hit = trace.integrator.center(i % 128, Math.floor(i / 128))
      assert.equal(hit.instance, expected.index)
      if (id === 'closed') {
        const { direct, indirect } = trace.integrator.sample(i % 128, Math.floor(i / 128), 0)
        assert.deepEqual(direct, [0, 0, 0])
        assert.deepEqual(indirect, [0, 0, 0])
      }
      return hit.depth
    })
    if (depths) assert.deepEqual(values, depths)
    else depths = values
  }
  assert.equal(keys.size, 3)
})
