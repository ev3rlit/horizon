import { browserTest } from './browser.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { compare } from '../../../tests/pixels.mjs'

// Test only. Vary ordering without changing vertex positions, material graphs,
// pass count or camera. No mode switches in shipping code.
const output = process.env.OUT ?? 'artifacts/order'
await mkdir(output, { recursive: true })
const fixture = {
  name: 'order-experiment',
  enforce: 'pre',
  transform(source, id) {
    if (id.endsWith('/src/three/renderer.ts')) {
      const anchor = 'water.position.y = world.water.level'
      assert.ok(source.includes(anchor))
      return source.replace(anchor, anchor + '\nwater.renderOrder = window.waterFirst ? -1 : 0')
    }
  },
}
const options = {
  width: Number(process.env.WIDTH ?? 960),
  height: Number(process.env.HEIGHT ?? 400),
  count: Number(process.env.FRAMES ?? 12),
  gl: process.env.GL === '1',
}
const ids = (process.env.WORLDS ?? '00-rime,01-boreal').split(',')
const variants = (process.env.CASES ?? 'base,reverse,water,combined,control').split(',')
assert.ok(options.count >= 4 && options.count <= 120 && Number.isInteger(options.count))
const report = { options, ids, variants, results: [] }
await browserTest(
  async (browser, url) => {
    report.browser = browser.version()
    const { width, height } = options
    const page = await browser.newPage({ viewport: { width, height } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
        errors.push(m.text().slice(0, 300))
    })
    await page.goto(url + '/examples/studio/tests/bench.html')
    report.device = await page.evaluate(async ({ width, height, gl }) => {
      const { ThreeRenderer } = await import('/src/three/renderer.ts')
      const { Runtime, compile } = await import('/packages/engine/src/index.ts')
      const { catalog } = await import('/examples/studio/host/catalog.ts')
      const canvas = document.querySelector('canvas')
      const renderer = await ThreeRenderer.create(canvas, gl)
      renderer.resize(width, height)
      const runtime = new Runtime(renderer, async (world) => {
        const data = compile(world)
        if (window.reverseRows) {
          const { indices } = data.terrain
          const size = world.render.terrainCells * 6
          const copy = indices.slice()
          for (let i = 0; i < indices.length; i += size)
            indices.set(copy.subarray(i, i + size), indices.length - i - size)
        }
        return data
      })
      Object.assign(window, { runtime, renderer, canvas, catalog })
      return renderer.device
    }, options)
    for (const id of ids) {
      const original = []
      for (const variant of variants) {
        assert.ok(['base', 'reverse', 'water', 'combined', 'control'].includes(variant))
        const sample = await page.evaluate(
          async ({ id, variant, count }) => {
            window.reverseRows = ['reverse', 'combined'].includes(variant)
            window.waterFirst = ['water', 'combined'].includes(variant)
            await runtime.load(catalog[id + '.json'])
            const draw = (frame) => runtime.draw(runtime.frameAt(frame))
            const next = () => new Promise((resolve) => requestAnimationFrame(resolve))
            const images = []
            for (const frame of [0, 240, 480]) {
              draw(frame)
              images.push(canvas.toDataURL().split(',')[1])
            }
            await renderer.submitted()
            const interval = [],
              cpu = []
            for (let i = 0; i < count; i++) {
              const frame = Math.round((i * 552) / (count - 1))
              const begin = performance.now()
              draw(frame)
              cpu.push(performance.now() - begin)
              await Promise.all([next(), renderer.submitted()])
              interval.push(performance.now() - begin)
            }
            return { id, variant, interval, cpu, stats: renderer.stats, images }
          },
          { id, variant, count: options.count },
        )
        sample.checks = sample.images.map((data, i) => {
          const png = Buffer.from(data, 'base64')
          if (!original[i]) original[i] = png
          return compare(original[i], png, 255, 255)
        })
        delete sample.images
        const sorted = [...sample.interval].sort((a, b) => a - b)
        const p = (q) => sorted[Math.ceil(sorted.length * q) - 1]
        sample.p50 = p(0.5)
        sample.p95 = p(0.95)
        sample.mean = sorted.reduce((a, b) => a + b) / sorted.length
        console.log(
          id,
          variant,
          'p50',
          sample.p50.toFixed(1),
          'mean',
          sample.mean.toFixed(1),
          'calls',
          sample.stats.calls,
          'max RGB mean',
          Math.max(...sample.checks.map((s) => s.mean)).toFixed(4),
        )
        report.results.push(sample)
        await writeFile(output + '/results.json', JSON.stringify(report, null, 2) + '\n')
        assert.deepEqual(errors, [])
      }
    }
    await page.evaluate(() => runtime.dispose())
  },
  [fixture],
)
