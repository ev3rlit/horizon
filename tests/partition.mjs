import { browserTest } from './browser.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { compare } from './pixels.mjs'
import os from 'node:os'
const terrain = process.argv.includes('--terrain')
const options = {
  target: terrain ? 'terrain' : 'instances',
  id: process.env.WORLD ?? '03-krossa',
  width: +(process.env.WIDTH ?? 960),
  height: +(process.env.HEIGHT ?? 400),
  count: +(process.env.FRAMES ?? 8),
  gl: process.env.GL === '1',
}
assert.ok(Number.isInteger(options.count) && options.count >= 4)
const out = process.env.OUT ?? (terrain ? 'artifacts/terrain-partition' : 'artifacts/partition')
await mkdir(out, { recursive: true })
const fixture = {
  name: 'partition-test',
  enforce: 'pre',
  transform(source, id) {
    if (id.endsWith('/src/three/geometry.ts')) {
      if (terrain) {
        const mark = 'terrainBatches(data)'
        assert.ok(source.includes(mark))
        return source.replace(mark, 'terrainBatches(data,window.partitionFactor)')
      }
      const before = 'const stoneLimit'
      const end = 'const grassLimit = 1536'
      assert.ok(source.includes(before) && source.includes(end))
      const cuts =
        'const ratio = window.partitionFactor; const stoneLimit=ratio>0?Math.max(1,Math.round(192*ratio)):32000; const grassLimit=ratio>0?Math.max(1,Math.round(768*ratio)):72000'
      return (
        source.slice(0, source.indexOf(before)) + cuts + source.slice(source.indexOf(end) + end.length)
      )
    }
  },
}
const errors = []
await browserTest(
  async (browser, url) => {
    const page = await browser.newPage({ viewport: { width: options.width, height: options.height } })
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
        errors.push(m.text().slice(0, 400))
    })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(url + '/tests/bench.html')
    const device = await page.evaluate(async ({ width, height, gl }) => {
      const { ThreeRenderer } = await import('/src/three/renderer.ts')
      const { Runtime } = await import('/src/engine/index.ts')
      const { generate } = await import('/src/host/worker.ts')
      const { catalog } = await import('/src/host/catalog.ts')
      const canvas = document.querySelector('canvas')
      const renderer = await ThreeRenderer.create(canvas, gl)
      renderer.resize(width, height)
      const runtime = new Runtime(renderer, generate)
      Object.assign(window, { canvas, renderer, runtime, catalog })
      return renderer.device
    }, options)
    const original = []
    const report = {
      options,
      browser: browser.version(),
      device,
      system: {
        os: os.type() + ' ' + os.release(),
        cpu: os.cpus()[0].model,
        cores: os.availableParallelism(),
        power: process.env.POWER_STATE ?? 'unknown',
      },
      results: [],
    }
    console.log(report.browser, device.api, device.name)
    const settings = process.env.RATIOS ?? (terrain ? '0,49152,12288,24576,0' : '0,1,0.5,2,0')
    for (const ratio of settings.split(',').map(Number)) {
      assert.ok(Number.isFinite(ratio) && ratio >= 0 && (!terrain || ratio === 0 || ratio >= 2048))
      const data = await page.evaluate(
        async ({ ratio, count, id }) => {
          window.partitionFactor = ratio
          await runtime.load(catalog[id + '.json'])
          const images = []
          const draw = (frame) => runtime.draw(runtime.frameAt(frame))
          for (const frame of [0, 192, 480]) {
            draw(frame)
            images.push(canvas.toDataURL().split(',')[1])
          }
          await renderer.submitted()
          const frames = []
          for (let i = 0; i < count; i++) {
            const frame = Math.round((680 * i) / (count - 1))
            const start = performance.now()
            draw(frame)
            const cpu = performance.now() - start
            await Promise.all([renderer.submitted(), new Promise((r) => requestAnimationFrame(r))])
            frames.push({ frame, cpu, interval: performance.now() - start, ...renderer.stats })
          }
          return { ratio, images, frames }
        },
        { ratio, count: options.count, id: options.id },
      )
      const checks = []
      for (const [i, png] of data.images.entries()) {
        const image = Buffer.from(png, 'base64')
        if (!original[i]) {
          original[i] = image
          await writeFile(out + '/frame-' + [0, 192, 480][i] + '.png', image)
        }
        checks.push(compare(original[i], image))
      }
      delete data.images
      const summary = {}
      for (const name of ['interval', 'cpu', 'calls', 'triangles']) {
        const values = data.frames.map((x) => x[name]).sort((a, b) => a - b)
        const p = (q) => values[Math.ceil(values.length * q) - 1]
        summary[name] = {
          mean: values.reduce((a, b) => a + b) / values.length,
          p50: p(0.5),
          p95: p(0.95),
        }
      }
      console.log(
        ratio,
        'p50/p95',
        summary.interval.p50.toFixed(1),
        summary.interval.p95.toFixed(1),
        'cpu',
        summary.cpu.p50.toFixed(2),
        'draw calls',
        summary.calls.p50,
        'triangles',
        summary.triangles.p50,
        'RGB mean',
        Math.max(...checks.map((c) => c.mean)).toFixed(6),
      )
      assert.ok(summary.calls.p95 < 1500, 'Unbounded spatial partitioning')
      report.results.push({ ...data, checks, summary })
      await writeFile(out + '/results.json', JSON.stringify(report, null, 2) + '\n')
      assert.deepEqual(errors, [])
    }
    await page.evaluate(() => runtime.dispose())
  },
  [fixture],
)
