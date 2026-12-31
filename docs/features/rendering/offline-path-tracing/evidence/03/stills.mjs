// Run from the repository root. Small integration captures, never reference images.
import { scanFrame } from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import { pathTrace, output, deliver } from '@everlight/rendering/offline'
import { PNG } from 'pngjs'
import { writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const shots = { structure: [0, 160, 240], desert: [1, 344, 144], detail: [1, 150, 210] }
const [name, samples = '4'] = process.argv.slice(2)
const [shot, width, height] = shots[name]
const spp = Number(samples)
const frame = scanFrame(shot, { detail: name === 'detail', size: [width, height] })
const start = performance.now()
const { film, rgb, sourceKey, viewKey, deliveryKey, triangles } = await output(
  frame,
  pathTrace(spp, 1306),
)
const png = new PNG({ width, height })
let residual = 0
for (let i = 0; i < width * height; i++) {
  for (let c = 0; c < 3; c++) {
    const j = 3 * i + c
    png.data[i * 4 + c] = rgb[j]
    residual = Math.max(
      residual,
      Math.abs(film.radiance[j] - (film.emission[j] + film.direct[j] + film.indirect[j])),
    )
  }
  png.data[4 * i + 3] = 255
}
const image = PNG.sync.write(png)
writeFileSync(new URL(name + '.png', import.meta.url), image)
const result = {
  name,
  width,
  height,
  spp,
  sourceKey,
  viewKey,
  accumulation: film.key,
  deliveryKey,
  triangles,
  paths: film.paths,
  residual: film.maxPassError,
  deliveredResidual: residual,
  elapsedS: (performance.now() - start) / 1000,
  png: createHash('sha256').update(image).digest('hex'),
}
if (shot === 1) {
  const exposure = 1 / 2048
  const graded = deliver(film, exposure)
  for (let i = 0; i < width * height; i++) png.data.set(graded.rgb.subarray(i * 3, i * 3 + 3), 4 * i)
  const bytes = PNG.sync.write(png)
  writeFileSync(new URL(name + '-display.png', import.meta.url), bytes)
  result.display = {
    exposure,
    deliveryKey: graded.deliveryKey,
    png: createHash('sha256').update(bytes).digest('hex'),
  }
}
writeFileSync(new URL(name + '.json', import.meta.url), JSON.stringify(result, null, 2) + '\n')
console.log(result)
