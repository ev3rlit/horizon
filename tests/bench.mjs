import { browserTest } from './browser.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const bloom = Number(process.env.BLOOM ?? 0.18)
const cells = Number(process.env.CELLS ?? 384)
const dry = process.env.DRY === '1'
const scale = Number(process.env.SCALE ?? 1)
const count = Number(process.env.FRAMES ?? 24)
const width = Number(process.env.WIDTH ?? 960)
const height = Number(process.env.HEIGHT ?? Math.round(width / 2.4))
const output = process.env.OUT ?? 'artifacts/bench'
await mkdir(output, { recursive: true })
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width, height } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto(url + '/tests/bench.html')
  const meta = await page.evaluate(
    async ({ width, height, gl, cells, scale, dry, bloom }) => {
      const { ThreeRenderer } = await import('/src/three/renderer.ts')
      const { Runtime } = await import('/src/engine/runtime.ts')
      const { generate } = await import('/src/host/worker.ts')
      const { plumeStride } = await import('/src/engine/sand.ts')
      const { waterGrid } = await import('/src/three/water-grid.ts')
      const { coverCapacity } = await import('/src/engine/cover.ts')
      const { catalog } = await import('/src/host/catalog.ts')
      const canvas = document.querySelector('canvas')
      const renderer = await ThreeRenderer.create(canvas, gl)
      renderer.resize(width, height)
      const runtime = new Runtime(renderer, async (w, signal) => {
        const t = performance.now(),
          output = await generate(w, signal)
        window.compileMs = performance.now() - t
        // One terrain and one box per section per view. Allow the sky dome and
        // the fullscreen passes, but reject re-rendering geometry for bloom.
        window.triangleLimit =
          (w.water ? 2 : 1) *
            ((output.terrain.surround ?? output.terrain).indices.length / 3 +
              output.sections.length * 12 +
              2 * ((output.terrain.crests?.length ?? 0) / plumeStride) +
              output.plants.reduce(
                (total, tuft) =>
                  total + (tuft.family === 'fescue' ? 13 : tuft.family === 'sedge' ? 54 : 63),
                0,
              ) +
              coverCapacity(w) * (w.terrain.elevation?.biome === 'sandstone' ? 59 : 30) +
              output.rocks.reduce(
                (total, { scale: [width] }) =>
                  total +
                  (w.terrain.profile !== 'tundra' || width < 0.76 ? 80 : width < 2.4 ? 180 : 500),
                0,
              ) +
              3200) +
          100 +
          (w.terrain.profile === 'tundra' && w.water
            ? waterGrid(output.terrain, w.water.level).index.count / 3
            : 0)
        return output
      })
      for (const name in catalog) {
        const world = JSON.parse(catalog[name])
        if (dry) world.water = null
        Object.assign(world.render, { resolution: scale, terrainCells: cells, bloom })
        catalog[name] = JSON.stringify(world)
      }
      const device = renderer.device
      Object.assign(window, { renderer, runtime, catalog, canvas })
      return {
        width,
        height,
        cells,
        dry,
        scale,
        bloom,
        backend: renderer.backend,
        adapter: device.name,
        device,
        worlds: Object.keys(catalog),
      }
    },
    { width, height, cells, dry, scale, bloom, gl: process.env.GL === '1' },
  )
  if (process.env.WORLD) meta.worlds = meta.worlds.filter((id) => id.includes(process.env.WORLD))
  assert.ok(meta.worlds.length, 'No matching world')
  console.log(meta)
  const results = []
  for (const id of meta.worlds) {
    const data = await page.evaluate(
      async ({ id, count }) => {
        const start = performance.now()
        await runtime.load(catalog[id])
        const load = performance.now() - start
        const next = () => new Promise((resolve) => requestAnimationFrame(resolve))
        let frame = 0
        function draw() {
          runtime.clock.seek((frame++ / 24) % runtime.clock.duration)
          runtime.draw()
        }
        for (let i = 0; i < 6; i++) {
          draw()
          await next()
        }
        const intervals = [],
          submit = []
        await next()
        let prev = performance.now()
        for (let i = 0; i < count; i++) {
          const t = performance.now()
          draw()
          submit.push(performance.now() - t)
          await Promise.all([renderer.submitted(), next()])
          const now = performance.now()
          intervals.push(now - prev)
          prev = now
        }
        runtime.draw()
        const stats = renderer.stats
        const summary = (a) => {
          const sorted = [...a].sort((x, y) => x - y)
          const p = (q) => Number(sorted[Math.ceil(q * sorted.length) - 1].toFixed(2))
          return {
            mean: Number((a.reduce((x, y) => x + y, 0) / a.length).toFixed(2)),
            p50: p(0.5),
            p95: p(0.95),
          }
        }
        return {
          id,
          load,
          compileMs,
          triangleLimit,
          stats,
          frameMs: summary(intervals),
          cpuSubmitMs: summary(submit),
          intervals,
          submit,
        }
      },
      { id, count },
    )
    results.push(data)
    const { intervals, submit, ...summary } = data
    console.log(summary)
    assert.ok(
      data.stats.triangles > 0 && data.stats.triangles <= data.triangleLimit,
      'Unexpected number of geometry submissions',
    )
    for (const t of (process.env.STILLS ?? '0').split(',').map(Number)) {
      const base64 = await page.evaluate((t) => {
        runtime.clock.seek(t)
        runtime.draw()
        return canvas.toDataURL().split(',')[1]
      }, t)
      await writeFile(output + '/' + id.slice(0, -5) + '-' + t + '.png', Buffer.from(base64, 'base64'))
    }
  }
  await page.evaluate(() => runtime.dispose())
  await writeFile(
    output + '/results.json',
    JSON.stringify({ meta, version: browser.version(), results }, null, 2),
  )
  assert.deepEqual(errors, [])
})
