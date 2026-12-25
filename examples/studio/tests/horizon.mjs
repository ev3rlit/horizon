import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { PNG } from 'pngjs'
import { browserTest } from './browser.mjs'

const out = process.env.OUT ?? 'artifacts/horizon'
const width = 1224,
  height = 510
const crops = [
  { frame: 720, left: 496, top: 118, w: 480, h: 78 },
  { frame: 637, left: 400, top: 90, w: 580, h: 104 },
]
const modes = ['dense', 'old', 'cap32', 'cap56']
await mkdir(out, { recursive: true })
// Trial the three alternatives only in this benchmark. The normal 32-step
// code path, sky and the rest of the scene are shared across all four runs.
const fixture = {
  name: 'foreground-cloud-sampling',
  enforce: 'pre',
  transform(source, id) {
    if (!id.endsWith('/src/three/weather.ts')) return
    const start = 'const maxSteps = skyPass ? 40 : 32'
    const cut = 'const q = eye.add(ray.mul(d))'
    const i = source.indexOf(start),
      j = source.indexOf(cut, i)
    assert.ok(i > 0 && j > i)
    const march = source
      .slice(i, j)
      .replace(
        start,
        `const maxSteps=skyPass?40:window.sampling==='old'?10:window.sampling==='dense'?96:window.sampling==='cap56'?56:32`,
      )
      .replace(/const linear = skyPass\s*\?/, `const linear = skyPass || window.sampling==='dense' ?`)
      .replace(
        ': float(0.5)',
        `: window.sampling==='old'?interleavedGradientNoise(screenCoordinate.xy).sub(.5).mul(.23).add(.5):float(.5)`,
      )
    assert.ok(march.includes('mul(.23)') && march.includes("window.sampling==='dense' ?"))
    return (
      source
        .slice(0, i)
        .replace('  screenCoordinate,', '  interleavedGradientNoise, screenCoordinate,') +
      march +
      source.slice(j)
    )
  },
}
const distribution = (image, reference, { left, top, w, h }) => {
  const residuals = []
  let max = 0,
    bad = 0
  for (let y = top; y < top + h; y++)
    for (let x = left; x < left + w; x++) {
      let diff = 0
      for (let c = 0; c < 3; c++) {
        const i = 4 * (y * image.width + x) + c
        const v = Math.abs(image.data[i] - reference.data[i])
        diff = Math.max(diff, v)
        residuals.push(v)
      }
      if (diff >= 8) bad++
      max = Math.max(diff, max)
    }
  residuals.sort((a, b) => a - b)
  return {
    rms: Math.sqrt(residuals.reduce((a, d) => a + d * d, 0) / residuals.length),
    max,
    bad,
    p99: residuals[Math.ceil(0.99 * residuals.length) - 1],
  }
}
const errors = []
await browserTest(
  async (browser, url) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
        errors.push(m.text().slice(0, 400))
    })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(url + '/examples/studio/tests/bench.html')
    const device = await page.evaluate(async (gl) => {
      const { ThreeRenderer } = await import('/src/three/renderer.ts')
      const { Runtime } = await import('/packages/engine/src/index.ts')
      const { generate } = await import('/src/host/worker.ts')
      const { catalog } = await import('/examples/studio/host/catalog.ts')
      const canvas = document.querySelector('canvas')
      const renderer = await ThreeRenderer.create(canvas, gl)
      renderer.resize(innerWidth, innerHeight)
      const runtime = new Runtime(renderer, generate)
      Object.assign(window, { runtime, catalog, canvas })
      return renderer.device
    }, process.env.GL === '1')
    const report = {
      width,
      height,
      browser: browser.version(),
      device,
      os: os.type() + ' ' + os.release(),
      cpu: os.cpus()[0].model,
      cores: os.availableParallelism(),
      power: process.env.POWER_STATE ?? 'unknown',
      results: [],
    }
    const reference = new Map()
    for (const mode of modes) {
      await page.evaluate(async (mode) => {
        window.sampling = mode
        await runtime.load(catalog['03-krossa.json'])
      }, mode)
      for (const crop of crops) {
        const bytes = Buffer.from(
          await page.evaluate((frame) => {
            runtime.draw(runtime.frameAt(frame))
            return canvas.toDataURL().split(',')[1]
          }, crop.frame),
          'base64',
        )
        await writeFile(out + '/' + mode + '-' + crop.frame + '.png', bytes)
        const image = PNG.sync.read(bytes)
        assert.equal(image.width, width)
        assert.equal(image.height, height)
        if (mode === 'dense') reference.set(crop.frame, image)
        else {
          const run = { mode, ...crop, ...distribution(image, reference.get(crop.frame), crop) }
          report.results.push(run)
          console.log(mode, crop.frame, run.rms.toFixed(3), run.bad, run.p99)
        }
        assert.deepEqual(errors, [])
      }
    }
    await page.evaluate(() => runtime.dispose())
    await writeFile(out + '/results.json', JSON.stringify(report, null, 2) + '\n')
    const find = (m) => report.results.find((r) => r.mode === m && r.frame === 720)
    assert.ok(find('old').rms > 0 && find('cap32').rms < find('old').rms)
  },
  [fixture],
)
