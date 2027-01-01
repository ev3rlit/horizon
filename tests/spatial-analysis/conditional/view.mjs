// Only generated material bundles are used. Every column uses the same coupon and exposure.
import { readFileSync, writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { captures } from '../../../docs/features/procedural-material/catalog/improvement/light.mjs'
import {
  restoreMaterialGraph,
  materialPrimitives,
  bakeMaterial,
  materialSpatialTile,
} from '@everlight/rendering/material'

const d = 'docs/features/spatial-analysis/evidence-conditional'
const read = (path) => JSON.parse(readFileSync(d + '/' + path + '.json', 'utf8'))
const planks = process.argv[2] === '--planks'
const docs = planks
  ? [read('../evidence-reconstruction/ir/brown_planks_03'), read('brown_planks_03')]
  : [
      read('../evidence-reconstruction/ir/brick_4'),
      ...process.argv.slice(2).map((k) => read('brick-' + k + '-ir')),
    ]
const size = 256,
  stride = size + 6
const chart = new PNG({ width: stride * docs.length - 6, height: stride * 3 - 6 })
const encode = (x) =>
  Math.round(255 * Math.min(1, Math.max(0, x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)))
for (const [j, { bundle, render }] of docs.entries()) {
  const host = { functions: materialPrimitives, environment: { 'room@1': '1', 'finish@1': '1' } }
  const { plan } = restoreMaterialGraph(bundle, host, bundle.digest).read()
  const { samples } = materialSpatialTile(
    bakeMaterial(plan.surface, render),
    render.extentM,
    bundle.digest,
    'valid',
  )
  const views = captures(samples)
  for (const [k, light] of ['diffuse', 'directional', 'hdri'].entries()) {
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const pixel = 4 * ((k * stride + y) * chart.width + j * stride + x)
        const i = 3 * (Math.floor(y / 2) * render.width + Math.floor(x / 2))
        for (let c = 0; c < 3; c++) chart.data[pixel + c] = encode(views[light][i + c])
        chart.data[pixel + 3] = 255
      }
  }
}
writeFileSync(
  'artifacts/spatial-conditional/' + (planks ? 'planks.png' : 'preview.png'),
  PNG.sync.write(chart),
)
