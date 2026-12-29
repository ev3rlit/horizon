import assert from 'node:assert/strict'
import test from 'node:test'
import { bakeMaterial } from '@everlight/rendering/material'
import { saddle, welt, thread } from '../examples/procedural-modeling/motorcycle/materials.ts'

test('EMBER | the grain affects albedo, roughness and surface normals independently of a renderer', () => {
  const patch = { extentM: [0.045, 0.045], width: 64, height: 64 } as const
  const sample = (material: typeof saddle) => {
    const { planes } = bakeMaterial(material, patch)
    assert.ok(planes.every((channel) => channel.every(Number.isFinite)))
    const values = (layer: number, component = 0) => planes[layer].filter((_, i) => i % 4 === component)
    const red = values(0),
      roughness = values(1).map((x) => x ** 0.25)
    for (const axis of [0, 1]) {
      const gradient = values(2, axis)
      assert.ok(Math.min(...gradient) < 0 && Math.max(...gradient) > 0)
    }
    assert.ok(values(1, 1).every((x) => x === 0))
    return { red, roughness }
  }
  const leather = sample(saddle),
    edge = sample(welt),
    seam = sample(thread)
  assert.deepEqual(leather, sample(saddle))
  assert.ok(Math.max(...leather.red) > Math.min(...leather.red) * 1.5)
  assert.ok(Math.max(...leather.roughness) - Math.min(...leather.roughness) > 0.1)
  assert.ok(Math.max(...edge.red) < Math.min(...leather.red))
  assert.ok(Math.max(...leather.red) < Math.min(...seam.red))
  const average = (a: Float32Array) => a.reduce((n, x) => n + x, 0) / a.length
  assert.ok(average(edge.roughness) < average(leather.roughness))
  assert.ok(average(leather.roughness) < average(seam.roughness))
})
