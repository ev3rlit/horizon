// Lossless delivery of the actual traced film. No resampling or additional grade.
import { PNG } from 'pngjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { digest, read } from './metrics.mjs'
import { loadFrame } from '../../../../examples/rendering/spatial-scan/gpu-export.mjs'
const [dir, shot, api = 'webgpu', frame = '184', spp = '256'] = process.argv.slice(2)
const i = ['structure', 'desert', 'detail'].indexOf(shot)
assert(i >= 0 && ['webgpu', 'webgl2'].includes(api))
assert(['16', '256'].includes(spp) && Number.isInteger(+frame) && +frame >= 0 && +frame < 288)
const [width, height] = read('shots').views[i].size
const stem = join(
  dir,
  [api, shot, +spp === 256 ? 'export' : 'print', width, height, spp, frame, 1, 'all', 1306].join('.'),
)
const receipt = JSON.parse(readFileSync(stem + '.json'))
assert(!receipt.failure && !receipt.errors.length && !receipt.checkpoint?.paused)
assert.equal(receipt.results.length, 1)
const [film] = receipt.results
assert.deepEqual([film.width, film.height, film.spp, film.frame], [width, height, +spp, +frame])
assert.equal(film.paths, width * height * +spp)
assert.equal(film.reconstruction.frames, 0)
assert.equal(film.reconstruction.iterations, 3)
assert.equal(
  film.look,
  shot === 'structure' ? 'AgX' : 'amber -4 EV',
  'Review and export must use the same print',
)
const rgb =
  +spp === 256
    ? (
        await loadFrame(dir, {
          api,
          shot,
          width,
          height,
          spp: +spp,
          frame: +frame,
          key: film.key,
          viewKey: film.viewKey,
        })
      ).packet.rgb
    : readFileSync(stem + '.rgb')
assert.equal(digest(rgb), film.rgb)
assert.equal(rgb.length, width * height * 3)
const png = PNG.sync.write(
  { width, height, data: Buffer.from(rgb) },
  { inputColorType: 2, inputHasAlpha: false, colorType: 2 },
)
const image = PNG.sync.read(png)
assert.deepEqual([image.width, image.height], [width, height])
for (let j = 0; j < rgb.length; j++)
  if (rgb[j] !== image.data[j + Math.floor(j / 3)]) throw Error('RGB mismatch at ' + j)
writeFileSync(stem + '.png', png)
console.log(
  JSON.stringify({
    shot,
    width,
    height,
    spp: +spp,
    frame: +frame,
    paths: film.paths,
    viewKey: film.viewKey,
    rgb: film.rgb,
    png: digest(png),
  }),
)
