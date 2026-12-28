import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { leafTissue, tissueSide, tissueLevels } from './tissue'
import { meadow } from './planting'

test('leaf albedo, water loss, ridges and transmission are authored and filtered independently', () => {
  const data = leafTissue(meadow.seed)
  assert.equal(data.length, tissueLevels)
  assert.deepEqual(data, leafTissue(meadow.seed))
  for (let mip = 0; mip < data.length; mip++) {
    const side = tissueSide >> mip
    const p = data[mip]
    assert.equal(p.length, 4 * side * side)
    if (!mip) continue
    const src = data[mip - 1]
    for (let y = 0; y < side; y += 23)
      for (let x = 0; x < side; x += 7)
        for (let c = 0; c < 4; c++) {
          const a = y * 16 * side + x * 8 + c,
            b = a + 8 * side
          assert.equal(
            p[4 * (y * side + x) + c],
            Math.round((src[a] + src[a + 4] + src[b] + src[b + 4]) * 0.25),
          )
        }
  }
  for (const [x, w] of [
    [0, 64],
    [192, 64],
    [512, 256],
    [768, 256],
  ]) {
    for (let c = 0; c < 4; c++) {
      const values = new Set<number>()
      for (let i = x; i < x + w; i++)
        for (let y = 0; y < 512; y += 9) values.add(data[0][4 * (y * tissueSide + i) + c])
      assert.ok(values.size > 40)
    }
  }
})
