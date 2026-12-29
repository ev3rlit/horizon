import assert from 'node:assert/strict'
import { test } from 'node:test'
import { citrus, ivy, plant } from './plants'

const specimens = [
  { name: 'ivy', make: (seed: number) => ivy(seed, 3.2, 2.25), limit: 6400 },
  { name: 'rosette', make: (seed: number) => plant(seed, 0.7), limit: 1000 },
  { name: 'citrus', make: (seed: number) => citrus(seed, 2.67), limit: 5500 },
]

for (const { name, make, limit } of specimens) {
  test(name + ' produces deterministic editable material batches with neutral tints', () => {
    const parts = make(28),
      repeat = make(28)
    const ids = name === 'citrus' ? ['bark', 'leaf', 'fruit'] : ['bark', 'leaf']
    assert.deepEqual(
      parts.map((part) => part.id),
      ids,
    )
    let triangles = 0
    for (const [i, { id, geometry }] of parts.entries()) {
      const { position, uv, normal, color } = geometry.attributes
      assert.ok(geometry.index && geometry.index.count > 0 && geometry.index.count % 3 === 0)
      assert.ok(geometry.index.array.every((n) => n < position.count))
      triangles += geometry.index.count / 3
      assert.deepEqual(geometry.index.array, repeat[i].geometry.index?.array)
      for (const key of ['position', 'uv', 'normal', 'color']) {
        const channel = geometry.attributes[key]
        assert.equal(channel.count, position.count)
        assert.ok(channel.array.every(Number.isFinite))
        assert.deepEqual(channel.array, repeat[i].geometry.attributes[key].array)
      }
      assert.equal(uv.itemSize, 2)
      assert.ok(uv.array.every((value) => value >= 0 && (id === 'bark' || value <= 1)))
      let bases = 0,
        tips = 0
      for (let i = 0; i < position.count; i++) {
        const len = Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i))
        assert.ok(Math.abs(len - 1) < 0.001)
        assert.ok(Math.abs(color.getX(i) - color.getZ(i)) < 0.09)
        if (id === 'leaf' && (uv.getY(i) === 0 || uv.getY(i) === 1)) {
          assert.equal(uv.getX(i), 0.5)
          if (uv.getY(i) === 0) bases++
          else tips++
        }
      }
      if (id === 'leaf') assert.ok(bases > 0 && bases === tips)
      geometry.dispose()
      repeat[i].geometry.dispose()
    }
    assert.ok(triangles < limit)
  })
}

test('A larger tree preserves leaf and fruit maps while bark coordinates scale in metres', () => {
  const small = citrus(40, 1),
    large = citrus(40, 2)
  for (const [i, { id, geometry }] of small.entries()) {
    const uv = geometry.attributes.uv
    const other = large[i].geometry.attributes.uv
    for (let j = 0; j < uv.count; j++) {
      const scale = id === 'bark' ? 2 : 1
      assert.equal(other.getX(j), scale * uv.getX(j))
      assert.equal(other.getY(j), scale * uv.getY(j))
    }
    if (id === 'bark') {
      const firstBranch = Math.hypot(0.022, 0.29, -0.015)
      assert.ok(Math.abs(uv.getY(1) - firstBranch) < 1e-6)
    }
    geometry.dispose()
    large[i].geometry.dispose()
  }
})
