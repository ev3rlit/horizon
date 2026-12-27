import assert from 'node:assert/strict'
import { test } from 'node:test'
import { backends, capture, texel } from './lighting.kit'

for (const backend of backends)
  test(`ambient visibility and single cloud attenuation on ${backend}`, async () => {
    const [ao, sun] = await capture('lighting-visibility', backend, [
      'lighting.occlusion',
      'test.incident',
    ])
    const flat = texel(ao, 40, 32)
    const corner = texel(ao, 62, 32)
    const empty = texel(ao, 64, 0)
    assert.equal(flat[3], 1)
    assert.equal(empty[3], 1)
    assert.ok(Math.abs(flat[0] - 0.5) < 0.005 && flat[2] > 0.995)
    assert.ok(corner[3] > 0 && corner[3] < 0.99, `corner visibility ${corner[3]}`)
    assert.ok(corner[0] < flat[0], 'the open direction points away from the ledge')
    for (const [x, surface, air] of [
      [0, 40, 50],
      [1, 10, 12.5],
    ]) {
      const measured = texel(sun, x, 0)
      assert.ok(Math.abs(measured[0] - surface) < 0.05, `surface at ${x}: ${measured[0]}`)
      assert.ok(Math.abs(measured[1] - air) < 0.05, `air at ${x}: ${measured[1]}`)
    }
  })
