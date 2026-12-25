import { browserTest } from './browser.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const width = Number(process.env.WIDTH ?? 1200),
  height = Number(process.env.HEIGHT ?? 500)
const gl = process.argv.includes('--gl')
const cells = Number(process.env.CELLS ?? 832)
const out = process.env.OUT ?? 'artifacts/next/terrain'
await mkdir(out, { recursive: true })
await browserTest(async (browser, url) => {
  const errors = []
  const records = []
  for (const id of ['08-romsdalen.json', '07-jungfrau.json']) {
    const site = id.slice(3, -5)
    const refs = {}
    const variants = process.argv.includes('--skip-exact')
      ? ['reference', 'paged']
      : ['reference', 'exact', 'paged']
    for (const mode of variants) {
      const page = await browser.newPage({ viewport: { width, height } })
      page.on('console', (msg) => {
        if (
          msg.type() === 'error' ||
          /GPUValidationError|TSL:|recursion detected|Invalid ShaderModule|invalid bind group|shader error/i.test(
            msg.text(),
          )
        ) {
          if (errors.length < 5) console.error(msg.text().slice(0, 600))
          errors.push(msg.text().slice(0, 200))
        }
      })
      page.on('pageerror', (err) => {
        console.error(err.message)
        errors.push(err.message)
      })
      await page.goto(url + '/examples/studio/tests/bench.html')
      const options = { id, mode, cells, gl }
      const data = await page.evaluate(async ({ id, mode, cells, gl }) => {
        const { ThreeRenderer } = await import('/src/three/renderer.ts')
        const { Runtime, surfaceAt } = await import('/packages/engine/src/index.ts')
        const { generate } = await import('/src/host/worker.ts')
        const { catalog } = await import('/examples/studio/host/catalog.ts')
        const canvas = document.querySelector('canvas')
        const gpu = await ThreeRenderer.create(canvas, gl, true)
        let field
        const engine = new Runtime(gpu, async (...args) => {
          const data = await generate(...args)
          field = data.terrain
          return data
        })
        gpu.resize(innerWidth, innerHeight)
        const world = JSON.parse(catalog[id])
        world.render.terrainCells = cells
        world.render.rockPixelError ??= 1.4
        world.render.virtualGeometry = { raster: 'direct' }
        if (mode !== 'reference')
          world.render.virtualGeometry.terrain =
            mode === 'exact' ? { pages: 4096, pixelError: 0, uploads: 80 } : {}
        const [near, far] = world.water ? ['stones', 'pass'] : ['field', 'pass']
        const t0 = performance.now()
        if (!(await engine.load(JSON.stringify(world), { bookmark: near })))
          throw Error('Failed terrain load')
        const load = performance.now() - t0
        const cold = gpu.virtualGeometry.terrain
        const heights = () => world.bookmarks.map((b) => surfaceAt(field, b.eye[0], b.eye[2]))
        const before = heights()
        const views = {},
          photos = {}
        async function photo(label, view = 'color', frame) {
          gpu.setDebugView(view)
          for (let i = 0; i < 150; i++) {
            engine.draw(frame)
            await gpu.submitted()
            if (!gpu.virtualGeometry.pending && !gpu.virtualGeometry.missing) {
              engine.draw(frame)
              photos[label] = canvas.toDataURL().split(',')[1]
              views[label] = {
                ...gpu.virtualGeometry.terrain,
                rocks: gpu.virtualGeometry.clusters,
                frames: i + 1,
                failed: gpu.virtualGeometry.failed,
                calls: gpu.stats.calls,
                ms: gpu.stats.submitMs,
              }
              return
            }
            await new Promise(requestAnimationFrame)
          }
          throw Error('Terrain stream did not settle')
        }
        await photo('near')
        await photo('shadow', 'shadow')
        await photo('normal', 'normal')
        engine.recall(far)
        await photo('far')
        const high = engine.frameAt(0)
        high.pose = { eye: [world.water ? 8100 : 7300, 3700, -2400], target: [0, 1500, -500], fov: 51 }
        await photo('shift', 'color', high)
        engine.recall(near)
        await photo('return')
        const after = heights()
        const result = { load, device: gpu.device, cold, views, photos, before, after }
        await engine.dispose()
        if (gpu.virtualGeometry) throw Error('Page pool retained after dispose')
        return result
      }, options)
      await page.close()
      const { photos, ...report } = data
      if (process.env.NATIVE_GPU === '1') assert.ok(!report.device.software)
      assert.equal(report.device.api, gl ? 'WebGL 2' : 'WebGPU')
      assert.deepEqual(errors, [])
      assert.deepEqual(report.before, report.after)
      if (mode === 'reference') refs.heights = report.before
      assert.deepEqual(report.after, refs.heights)
      for (const [name, b64] of Object.entries(photos)) {
        const bytes = Buffer.from(b64, 'base64')
        await writeFile(join(out, [site, mode, name].join('-') + '.png'), bytes)
        if (mode === 'reference') refs[name] = bytes
        const v = report.views[name]
        v.difference = measureRGB(refs[name], bytes)
        if (name === 'return') report.repeat = measureRGB(Buffer.from(photos.near, 'base64'), bytes)
      }
      records.push({ site, mode, ...report })
      await writeFile(
        join(out, 'terrain.json'),
        JSON.stringify({ width, height, cells, records, errors }, null, 2),
      )
      console.log(
        site,
        mode,
        Object.entries(report.views).map(([name, v]) => [
          name,
          v.triangles ?? '-',
          +v.difference.mean.toFixed(4),
          v.difference.p99,
        ]),
      )
      for (const [name, v] of Object.entries(report.views)) {
        assert.equal(v.failed, 0)
        if (mode !== 'reference') {
          assert.ok(v.visible > 0 && v.visible === v.coarse + v.middle + v.fine)
          assert.ok(v.resident <= v.slots && v.pending === 0 && v.outer > 0)
          assert.ok(v.triangles <= v.sourceFaces)
          if (mode === 'exact') assert.equal(v.maxError, 0)
        }
        const limit = mode === 'paged' ? (name === 'normal' ? 5 : 1.25) : 0.5
        assert.ok(v.difference.mean < limit, mode + ' ' + site + ' ' + name + ' ' + v.difference.mean)
      }
      assert.ok(report.repeat.mean < 0.5 && report.repeat.p99 < 4)
    }
  }
})
