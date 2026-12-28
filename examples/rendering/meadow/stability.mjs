// Pixel reads belong to a separate replay. Never interpret this clock as FPS.
import { strict as assert } from 'node:assert'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { PNG } from 'pngjs'
import { startBrowser, renderPage, output } from './test-browser.mjs'

const n = 16
// All bounds in the native 1080p image. Select the same rays at 2160p.
const regions = {
  sky: [834, 165, 160, 88],
  ridge: [208, 476, 328, 96],
  canopy: [1038, 357, 418, 175],
  grass: [733, 823, 324, 144],
}
function inspect(bytes, width, height) {
  const { data, width: w, height: h } = PNG.sync.read(bytes)
  assert.deepEqual([w, h], [width, height * n])
  const count = w * height
  const light = new Uint8Array(n * count)
  for (let j = 0; j < light.length; j++) {
    const i = 4 * j
    assert.equal(data[i + 3], 255)
    light[j] = Math.round((54 * data[i] + 183 * data[i + 1] + 19 * data[i + 2]) / 256)
  }
  let maxSpan = 0
  const temporal = [],
    boundaries = []
  const hist = () => new Uint32Array(256)
  const contrasts = hist()
  let total = 0,
    temporalSum = 0,
    changes = 0,
    peak = 0,
    edges = 0
  for (let j = 1; j < n; j++) {
    temporal.push(hist())
    boundaries.push(hist())
  }
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const k = x + y * w
      let lo = 255,
        hi = 0,
        edge = false
      for (let t = 0; t < n; t++) {
        const i = k + count * t,
          a = light[i]
        total += a
        lo = Math.min(lo, a)
        hi = Math.max(hi, a)
        const contrast = Math.max(
          Math.abs(light[i - 1] - light[i + 1]),
          Math.abs(light[i - w] - light[i + w]),
        )
        edge ||= contrast >= 32
        contrasts[contrast]++
      }
      if (edge) edges++
      maxSpan = Math.max(maxSpan, hi - lo)
      for (let t = 1; t < n; t++) {
        const d = Math.abs(light[k + t * count] - light[k + (t - 1) * count])
        temporal[t - 1][d]++
        if (edge) boundaries[t - 1][d]++
        temporalSum += d
        if (d > 3) changes++
        peak = Math.max(d, peak)
      }
    }
  const size = (height - 2) * (w - 2)
  const percentile = (rows, p) => {
    const bins = hist()
    for (const row of rows)
      row.forEach((v, i) => {
        bins[i] += v
      })
    let left = Math.ceil(bins.reduce((s, x) => s + x, 0) * p)
    if (!left) return null
    return bins.findIndex((v) => (left -= v) <= 0)
  }
  const avg = total / (size * n)
  assert.ok(avg > 5 && avg < 250, 'invalid canvas capture')
  const frequency = (h) => h.map((row) => Object.fromEntries([...row.entries()].filter(([, x]) => x)))
  return {
    width,
    height,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    mean: avg,
    edges,
    spatialP99: percentile([contrasts], 0.99),
    meanAbsStep: temporalSum / size / (n - 1),
    over3: changes / size / (n - 1),
    p95: percentile(temporal, 0.95),
    p99: percentile(temporal, 0.99),
    peak,
    maxSpan,
    edgeP95: percentile(boundaries, 0.95),
    edgeP99: percentile(boundaries, 0.99),
    all: frequency(temporal),
    boundary: frequency(boundaries),
  }
}
const [api = 'webgpu', arg = '2160'] = process.argv.slice(2)
const height = +arg
assert.ok([1080, 2160].includes(height) && ['webgpu', 'webgl2'].includes(api))
const browser = await startBrowser()
try {
  const { page, check, advance, hardware } = await renderPage(browser, api, height, '&wind=0&reach=2')
  const measurements = []
  for (const wind of [false, true]) {
    if (wind) await page.keyboard.press('g')
    await advance(56)
    const { frames, crops } = await page.evaluate(
      ({ n, regions, factor }) =>
        new Promise((resolve) => {
          const canvas = document.getElementById('field')
          const frames = []
          const targets = Object.entries(regions).map(([name, rect]) => {
            const [x, y, w, h] = rect.map((v) => v * factor)
            const c = document.createElement('canvas')
            c.width = w
            c.height = h * n
            return {
              name,
              x,
              y,
              w,
              h,
              ctx: c.getContext('2d', { alpha: false, willReadFrequently: true }),
            }
          })
          function record({ detail: { frame, submission, paused, wind, pose, time } }) {
            for (const { x, y, w, h, ctx } of targets)
              ctx.drawImage(canvas, x, y, w, h, 0, frames.length * h, w, h)
            frames.push({ frame, submission, pose, paused, wind, time })
            if (frames.length < n) return
            document.removeEventListener('everlight:meadow-frame', record)
            resolve({
              frames,
              crops: targets.map(({ name, ctx, w, h }) => ({
                name,
                w,
                h,
                base64: ctx.canvas.toDataURL().split(',')[1],
              })),
            })
          }
          document.addEventListener('everlight:meadow-frame', record)
        }),
      { n, regions, factor: height / 1080 },
    )
    await check()
    frames.forEach((r, i) => {
      assert.equal(r.frame, frames[0].frame + i)
      assert.equal(r.submission, frames[0].submission + i)
      assert.deepEqual(r.pose, frames[0].pose)
      assert.ok(!r.paused && r.wind === wind && (!i || r.time > frames[i - 1].time))
    })
    const scores = {}
    for (const { name, w, h, base64 } of crops) {
      const bytes = Buffer.from(base64, 'base64')
      writeFileSync(join(output, [api, height, wind ? 'wind' : 'still', name].join('-') + '.png'), bytes)
      const q = (scores[name] = inspect(bytes, w, h))
      console.log(
        wind ? 'wind' : 'still',
        name,
        q.edges,
        q.meanAbsStep.toFixed(3),
        q.p95,
        q.p99,
        q.edgeP95,
        q.spatialP99,
        q.peak,
      )
    }
    assert.ok(scores.canopy.edges > 400 && scores.ridge.edges > 100)
    measurements.push({ wind, frames, scores })
  }
  writeFileSync(
    join(output, 'stability-' + api + '-' + height + '.json'),
    JSON.stringify({ hardware, regions, measurements }) + '\n',
  )
} finally {
  await browser.close()
}
