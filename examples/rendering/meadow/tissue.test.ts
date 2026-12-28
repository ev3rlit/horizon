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

test('real colour and normal atlases align at every leaf and blade mip', async () => {
  const { readFileSync } = await import('node:fs')
  const { atlasSizes } = await import('./scene')
  for (const id of ['cuticle', 'veins'] as const) {
    const content = readFileSync(new URL('./' + id + '.webp', import.meta.url))
    assert.equal(content.toString('ascii', 8, 12), 'WEBP')
    const type = content.toString('ascii', 12, 16)
    assert.ok(type === 'VP8X' || type === 'VP8 ')
    if (id === 'cuticle') {
      assert.equal(type, 'VP8X')
      assert.ok(content[20] & 16, 'leaf silhouettes need their alpha channel')
    }
    const size = atlasSizes[id]
    for (const axis of [0, 1]) {
      const side: number =
        type === 'VP8X'
          ? 1 + content.readUIntLE(24 + 3 * axis, 3)
          : content.readUInt16LE(26 + 2 * axis) & 16383
      assert.equal(side, size)
    }
    for (let i = 0; i < tissueLevels; i++) {
      assert.equal((size >> i) / 2, 8 * (128 >> i))
      assert.equal((size >> i) / 2, 4 * (256 >> i))
      assert.equal(size >> i, 2 * (1024 >> i))
    }
  }
})
