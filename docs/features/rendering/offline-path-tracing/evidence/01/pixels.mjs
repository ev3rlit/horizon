// Read the existing PNG captures only. Regions are from spatial-fui/scans/film.ko.md.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
const region = { left: [320, 637], right: [596, 622], width: 17, height: 33 }
function read(name) {
  const { width, height, data } = PNG.sync.read(
    readFileSync('docs/features/examples/spatial-fui/scans/renders/film/' + name + '.png'),
  )
  function mean([x, y]) {
    let sum = 0
    for (let j = y; j < y + region.height; j++)
      for (let i = x; i < x + region.width; i++) {
        const p = 4 * (j * width + i)
        sum += 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]
      }
    return sum / (region.width * region.height)
  }
  return {
    name,
    width,
    height,
    ...(name.includes('detail') && { left: mean(region.left), right: mean(region.right) }),
  }
}
const images = ['01-structure', '02-desert', '02-detail-live', '02-detail', '02-detail-sun'].map(read)
const [, , , normal, reversed] = images
assert.deepEqual(
  [normal.left, normal.right, reversed.left, reversed.right].map((v) => v.toFixed(2)),
  ['86.19', '128.47', '194.37', '82.56'],
)
console.log(JSON.stringify({ region, units: '8-bit sRGB weighted sum', images }, null, 2))
