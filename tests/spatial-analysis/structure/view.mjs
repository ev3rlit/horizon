// Only previously replayed procedural planes are rendered here. The source assets are never opened.
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { captures } from '../../../docs/features/procedural-material/catalog/improvement/light.mjs'
import { root, scratch, parent, read, events } from './plan.mjs'
import { scratch as oldScratch } from '../dev04/plan.mjs'
import { decoded } from './score.mjs'
const { rows } = read(join(root, 'crosscheck.json'))
const runs = read(join(root, 'summary.json')).summary
const ledger = events()
const encode = (x) =>
  Math.round(255 * Math.min(1, Math.max(0, x < 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)))
function views(run) {
  const old = run.startsWith('d')
  const dir = old ? parent : root,
    temp = old ? oldScratch : scratch
  const doc = read(join(dir, 'ir', run + '.json'))
  const receipt = read(join(dir, 'replay.json')).passes.find((r) => r.run === run)
  const { samples } = decoded(join(temp, 'replay', run + '.f32'), doc, receipt.sha256)
  const plane = captures(samples)
  const ball = captures(samples, 'sphere')
  const values = samples.heightM
  const average = values.reduce((a, b) => a + b, 0) / values.length
  const sd = Math.sqrt(values.reduce((a, b) => a + (b - average) ** 2, 0) / values.length)
  return [plane.directional, plane.diffuse, ball.hdri, null].map((pixels, k) => {
    const png = new PNG({ width: 128, height: 128 })
    for (let i = 0; i < 128 * 128; i++) {
      for (let c = 0; c < 3; c++)
        png.data[i * 4 + c] = pixels
          ? encode(pixels[3 * i + c])
          : Math.round(255 * Math.min(1, Math.max(0, 0.5 + (values[i] - average) / (6 * (sd || 1)))))
      png.data[i * 4 + 3] = k === 2 ? 255 * ball.mask[i] : 255
    }
    return 'data:image/png;base64,' + PNG.sync.write(png).toString('base64')
  })
}
for (const row of rows) {
  for (const key of ['A', 'B', 'C', 'current']) row[key].views = views(row[key].run)
  const run = row.current.run
  const { hypothesis, alternative, falsifier } = ledger.find(
    (x) => x.event === 'hypothesis' && x.run === run,
  ).action
  const sketch = ledger
    .filter((x) => x.event === 'reserve' && x.stage === 'sketch' && x.run === run)
    .at(-1).action
  Object.assign(row, {
    hypothesis,
    alternative,
    falsifier,
    reason: sketch.reason,
    prediction: sketch.prediction,
  })
  row.ops = runs.find((x) => x.run === run).functions
}
const template = readFileSync(new URL('view.html', import.meta.url), 'utf8')
writeFileSync(
  join(root, 'comparison.html'),
  template.replace(/\/\*DATA\*\/\s*null/, () => JSON.stringify(rows).replaceAll('<', '\\u003c')),
)
