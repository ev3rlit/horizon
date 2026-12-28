import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { atlasSizes } from './scene'

test('all 64 intermediate crown views have a distinct silhouette with clear borders', () => {
  const { width, height, data } = PNG.sync.read(readFileSync(new URL('./oblique.png', import.meta.url)))
  const side = atlasSizes.tilted / 8
  assert.equal(width, 8 * side)
  assert.equal(height, width)
  assert.equal(side, atlasSizes.trees / 9)
  for (let species = 0; species < 8; species++) {
    const covers = new Set<number>()
    for (let angle = 0; angle < 8; angle++) {
      let count = 0,
        alphaSum = 0
      for (let y = 0; y < side; y++)
        for (let x = 0; x < side; x++) {
          const a = data[4 * ((y + side * species) * width + x + side * angle) + 3]
          if (a < 24) continue
          assert.ok(x > 0 && x < side - 1 && y > 0 && y < side - 1)
          count++
          alphaSum += a
        }
      assert.ok(count > side * side * 0.045 && count < side * side * 0.69)
      covers.add(alphaSum)
    }
    assert.equal(covers.size, 8)
  }
})
