// Isolate the reconstruction filters. Use uncompressed faces at one
// fixed pose and exclude JPEG, rendering and I/O from the error metrics.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { PNG } from 'pngjs'
import { measureRGB } from '../../../tests/pixels.mjs'
import { unwrap, view } from '../scripts/panorama/sphere.mjs'

const root = process.env.OUT ?? 'artifacts/panorama'
const { size, results } = JSON.parse(await readFile(join(root, 'results.json'), 'utf8'))
const shot = results.find((r) => r.number === (process.argv[2] ?? '01'))
if (!shot) throw Error('촬영 지점 번호를 입력하세요. 첫 번째는 01입니다.')
const { number, yaw, pitch, fov, world, id } = shot
assert.match(number, /^\d\d$/)
const png = async (index, digest) => {
  const b = await readFile(join(root, number + '-' + index + '.png'))
  assert.equal(createHash('sha256').update(b).digest('hex'), digest)
  return b
}
const direct = await png(0, shot.direct)
const images = await Promise.all(
  shot.faces.map(async (hash, i) => PNG.sync.read(await png(i + 1, hash))),
)
const target = (width, height) => ({ width, height, data: new Uint8ClampedArray(4 * width * height) })
const sphere = target(4 * size, 2 * size)
const crop = target(1440, 600)
function contrast({ width: w, height: h, data }) {
  let sum = 0
  const luma = (i) => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
  for (let y = 0; y < h - 1; y++)
    for (let x = 0; x < w - 1; x++) {
      const i = (y * w + x) * 4
      const a = luma(i)
      sum += (luma(i + 4) - a) ** 2 + (luma(i + 4 * w) - a) ** 2
    }
  return Math.sqrt(sum / (2 * (w - 1) * (h - 1)))
}
const cases = []
const kernel = (high) => (high ? 'Catmull-Rom' : 'bilinear')
for (const a of [false, true]) {
  const overlap = unwrap(images, sphere, a)
  for (const b of [false, true]) {
    view(sphere, crop, yaw, pitch, fov, b)
    const sample = PNG.sync.write({ ...crop, data: Buffer.from(crop.data.buffer) })
    const { mean, p99, max } = measureRGB(direct, sample)
    cases.push({ unwrap: kernel(a), view: kernel(b), overlap, mean, p99, max, contrast: contrast(crop) })
  }
}
const reference = contrast(PNG.sync.read(direct))
await writeFile(
  join(root, number + '-filters.json'),
  JSON.stringify(
    {
      world,
      id,
      number,
      size,
      reference,
      source: shot.direct,
      faces: shot.faces,
      cases,
    },
    null,
    2,
  ) + '\n',
)
console.log(world, id, 'reference', reference)
console.table(
  cases.map(({ unwrap, view, mean, p99, contrast }) => ({ unwrap, view, mean, p99, contrast })),
)
