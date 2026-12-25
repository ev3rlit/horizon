import { browserTest } from './browser.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const out = process.env.OUT ?? 'artifacts/next/direct'
await mkdir(out, { recursive: true })
const width = Number(process.env.WIDTH ?? 960),
  height = Number(process.env.HEIGHT ?? 400)
const cells = Number(process.env.CELLS ?? 128)
await browserTest(async (browser, url) => {
  const errors = []
  const start = async () => {
    const page = await browser.newPage({ viewport: { width, height } })
    page.on('pageerror', (e) => {
      console.error(e.message)
      errors.push(e.message)
    })
    page.on('console', (m) => {
      if (
        m.type() === 'error' ||
        /GPUValidationError|TSL:|recursion detected|Invalid ShaderModule|untypeable|invalid bind group|shader error/i.test(
          m.text(),
        )
      ) {
        console.error(m.text().slice(0, 540))
        errors.push(m.text().slice(0, 200))
      }
    })
    await page.goto(url + '/examples/studio/tests/bench.html')
    return page
  }
  const kernel = await start()
  const measured = await kernel.evaluate(async () =>
    (await import('/examples/studio/tests/direct-kernel.ts')).verifyKernel(
      document.querySelector('canvas'),
    ),
  )
  await kernel.close()
  console.log(
    'Compared',
    measured.reports.map((a) => a.results.length),
    'GPU cuts against source IDs,',
    measured.draws,
    'indirect calls',
  )
  await writeFile(join(out, 'oracle.json'), JSON.stringify(measured, null, 2))
  assert.deepEqual(errors, [])
  if (process.argv.includes('--kernel')) return
  const records = [],
    gold = {}
  for (const raster of ['standard', 'direct']) {
    const page = await start()
    const range = []
    page.on('response', (r) => {
      if (r.url().includes('.avg') && r.request().headers().range) range.push(r.status())
    })
    const info = await page.evaluate(
      async ({ raster, cells }) => {
        const { ThreeRenderer } = await import('/src/three/renderer.ts')
        const { Runtime } = await import('/packages/engine/src/index.ts')
        const { generate } = await import('/src/host/worker.ts')
        const { catalog } = await import('/examples/studio/host/catalog.ts')
        const canvas = document.querySelector('canvas')
        const gpu = await ThreeRenderer.create(canvas, false, true)
        const engine = new Runtime(gpu, generate)
        gpu.resize(innerWidth, innerHeight)
        const world = JSON.parse(catalog['08-romsdalen.json'])
        world.render.terrainCells = cells
        world.render.virtualGeometry = { raster }
        const photos = {},
          views = {}
        const draw = async () => {
          engine.draw()
          await gpu.submitted()
        }
        const settle = async () => {
          for (let i = 0; i < 65; i++) {
            await draw()
            if (!gpu.virtualGeometry.pending && !gpu.virtualGeometry.missing) return
            await new Promise(requestAnimationFrame)
          }
          throw Error('Streaming stalled ' + JSON.stringify(gpu.virtualGeometry))
        }
        if (!(await engine.load(JSON.stringify(world), { bookmark: 'stones' })))
          throw Error('Load failed')
        const cold = gpu.virtualGeometry
        for (const id of ['stones', 'reach', 'wall', 'stones']) {
          engine.recall(id)
          await settle()
          engine.draw()
          const key = photos[id] ? 'return' : id
          photos[key] = canvas.toDataURL().split(',')[1]
          views[key] = { ...gpu.virtualGeometry, calls: gpu.stats.calls }
        }
        const p = await engine.capture({ frame: 397 })
        const reader = new FileReader()
        photos.capture = await new Promise((resolve) => {
          reader.onload = () => resolve(reader.result.split(',')[1])
          reader.readAsDataURL(new Blob([p]))
        })
        const walk = []
        for (let f = 358; f <= 405; f++) {
          const t = performance.now()
          engine.draw(engine.frameAt(f))
          const cpu = performance.now() - t
          await gpu.submitted()
          if (f >= 370) walk.push({ f, cpu, ms: performance.now() - t, calls: gpu.stats.calls })
        }
        const r = { raster, cold, views, walk, photos, device: gpu.device }
        await engine.dispose()
        if (gpu.virtualGeometry) throw Error('Leaked stream')
        return r
      },
      { raster, cells },
    )
    await page.close()
    const { photos, ...report } = info
    report.ranges = range
    report.errors = errors.slice()
    for (const [id, raw] of Object.entries(photos)) {
      const b = Buffer.from(raw, 'base64')
      if (raster === 'standard') gold[id] = b
      await writeFile(join(out, raster + '-' + id + '.png'), b)
      report[id] = measureRGB(gold[id], b)
      console.log(raster, id, report[id].mean.toFixed(3), report[id].p99, report.views[id]?.drawn ?? '-')
    }
    records.push(report)
    await writeFile(join(out, 'report.json'), JSON.stringify(records, null, 2))
    assert.deepEqual(errors, [])
    if (process.env.NATIVE_GPU === '1') assert.ok(!report.device.software && !report.device.fallback)
    assert.equal(report.device.api, 'WebGPU')
    assert.equal(report.views.stones.raster, raster)
    if (raster === 'direct') {
      assert.ok(range.length > 2 && range.every((x) => x === 206))
      for (const p of Object.keys(photos))
        assert.ok(report[p].mean < 0.5 && report[p].p99 < 4, 'Visual drift ' + p)
      assert.ok(report.views.stones.drawn > 0)
      assert.ok(report.views.stones.uploaded > report.cold.uploaded)
      for (const [id, v] of Object.entries(report.views)) {
        assert.equal(v.failed, 0)
        assert.equal(v.drawn, records[0].views[id].clusters, id + ' wrong cluster count')
      }
    }
  }
})
