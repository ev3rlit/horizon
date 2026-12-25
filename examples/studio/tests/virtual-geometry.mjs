import { browserTest } from './browser.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
const out = process.env.OUT ?? 'artifacts/virtual'
await mkdir(out, { recursive: true })
const width = Number(process.env.WIDTH ?? 960)
const height = Number(process.env.HEIGHT ?? 400)
const cells = Number(process.env.CELLS ?? 128)
const frames = Number(process.env.FRAMES ?? 64)
const reports = []
const movement = process.argv.includes('--walk')
const shots = {}
await browserTest(async (browser, url) => {
  for (const mode of ['standard', 'hardware', 'hybrid', 'no-occlusion', 'reverse', 'webgl']) {
    const page = await browser.newPage({ viewport: { width, height } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (
        m.type() === 'error' ||
        /recursion detected|GPUValidationError|GL_INVALID|shader error|attribute .*not found|invalid bind group/i.test(
          m.text(),
        )
      )
        errors.push(m.text().slice(0, 400))
    })
    const ranges = []
    page.on('response', (r) => {
      if (r.url().includes('crags.vg.bin') && r.request().headers().range) ranges.push(r.status())
    })
    await page.goto(url + '/examples/studio/tests/bench.html')
    const info = await page.evaluate(
      async ({ mode, cells, frames, movement }) => {
        const { ThreeRenderer } = await import('/src/three/renderer.ts')
        const { Runtime } = await import('/packages/engine/src/index.ts')
        const { generate } = await import('/src/host/worker.ts')
        const { catalog } = await import('/examples/studio/host/catalog.ts')
        const canvas = document.querySelector('canvas')
        const gpu = await ThreeRenderer.create(canvas, mode === 'webgl', mode === 'reverse')
        const engine = new Runtime(gpu, generate)
        gpu.resize(innerWidth, innerHeight)
        const w = JSON.parse(catalog['08-romsdalen.json'])
        w.render.terrainCells = cells
        const raster = mode === 'standard' || mode === 'hybrid' ? mode : 'hardware'
        w.render.virtualGeometry = { raster, occlusion: mode !== 'no-occlusion', reads: 10 }
        const counts = {}
        const add = (name) => {
          counts[name] = (counts[name] ?? 0) + 1
        }
        // Observe actual backend submissions, including the addon's hybrid
        // dispatch and indirect calls. No changes to draw arguments or buffers.
        if (gpu.device.compute) {
          for (const [klass, method] of [
            [GPURenderPassEncoder, 'drawIndirect'],
            [GPURenderPassEncoder, 'drawIndexedIndirect'],
            [GPUComputePassEncoder, 'dispatchWorkgroupsIndirect'],
          ]) {
            const original = klass.prototype[method]
            klass.prototype[method] = function (...args) {
              add(method)
              return original.apply(this, args)
            }
          }
          const compute = gpu.gpu.compute
          gpu.gpu.compute = function (nodes, ...args) {
            for (const node of Array.isArray(nodes) ? nodes : [nodes])
              if (node.name?.includes('DrawingPipeline')) add(node.name)
            return compute.call(this, nodes, ...args)
          }
        }
        const renderer = gpu.gpu
        const standard = renderer.drawingPipeline
        const photos = {}
        const photo = async (name) => {
          const blob = await new Promise((resolve) => canvas.toBlob(resolve))
          const reader = new FileReader()
          photos[name] = await new Promise((resolve) => {
            reader.onload = () => resolve(reader.result.split(',')[1])
            reader.readAsDataURL(blob)
          })
        }
        const p = await engine.load(JSON.stringify(w), { bookmark: 'stones' })
        if (!p) throw Error('virtual world load failed')
        const cold = gpu.virtualGeometry
        const intervals = []
        for (let i = 0; i < frames; i++) {
          const t = performance.now()
          engine.draw()
          if (renderer.drawingPipeline !== standard) throw Error('pipeline leaked')
          await gpu.submitted()
          if (i >= frames - 12) intervals.push(performance.now() - t)
          if (i < 10) await new Promise(requestAnimationFrame)
        }
        engine.draw()
        await photo('stones')
        const warm = gpu.virtualGeometry
        const before = gpu.memory
        const calls = gpu.stats.calls
        const sample =
          gpu.device.compute && gpu.timer.supported
            ? { ms: await gpu.timer.sample(() => engine.draw(), true), labels: gpu.timer.labels }
            : undefined
        for (const frame of [397, 609, 0, 397]) {
          engine.draw(engine.frameAt(frame))
          await gpu.submitted()
        }
        for (let i = 0; i < 16; i++) {
          engine.draw(engine.frameAt(397))
          await gpu.submitted()
        }
        engine.draw(engine.frameAt(397))
        await photo('reach')
        const reached = gpu.virtualGeometry
        if (mode === 'hardware' || mode === 'standard') {
          gpu.setDebugView('normal')
          engine.draw()
          gpu.setDebugView('color')
          const png = await engine.capture({ frame: 397 })
          const reader = new FileReader()
          photos.capture = await new Promise((resolve) => {
            reader.onload = () => resolve(reader.result.split(',')[1])
            reader.readAsDataURL(new Blob([png]))
          })
          if (renderer.drawingPipeline !== standard) throw Error('capture leaked')
        }
        if (mode === 'hardware') {
          w.render.virtualGeometry.debug = true
          await engine.load(JSON.stringify(w), { bookmark: 'stones' })
          for (let i = 0; i < frames; i++) {
            engine.draw()
            await gpu.submitted()
          }
          engine.draw()
          await photo('clusters')
        }
        const walk = []
        if (movement && mode !== 'reverse' && mode !== 'webgl' && mode !== 'no-occlusion') {
          if (mode === 'hardware') {
            w.render.virtualGeometry.debug = false
            await engine.load(JSON.stringify(w), { bookmark: 'stones' })
          }
          for (let i = 0; i < frames; i++) {
            engine.draw(engine.frameAt(370))
            await gpu.submitted()
          }
          for (let i = 370; i <= 405; i++) {
            const t = performance.now()
            engine.draw(engine.frameAt(i))
            const submit = performance.now() - t
            await gpu.submitted()
            walk.push({
              index: i,
              submit,
              ms: performance.now() - t,
              geometry: gpu.virtualGeometry,
              draws: gpu.stats.calls,
              resources: gpu.memory.geometries,
            })
          }
        }
        const result = {
          mode,
          sample,
          counts,
          walk,
          photos,
          cold,
          warm,
          reached,
          device: gpu.device,
          intervals,
          calls,
          before,
          after: gpu.memory,
        }
        await engine.dispose()
        if (gpu.virtualGeometry) throw Error('stage leaked')
        return result
      },
      {
        mode,
        cells,
        movement,
        frames: mode === 'webgl' || mode === 'reverse' || mode === 'standard' ? 24 : frames,
      },
    )
    await page.close()
    const { photos, ...report } = info
    Object.assign(report, { width, height, cells, ranges, errors })
    shots[mode] = {}
    for (const [key, encoded] of Object.entries(photos)) {
      const png = Buffer.from(encoded, 'base64')
      shots[mode][key] = png
      await writeFile(join(out, mode + '-' + key + '.png'), png)
      if (shots.standard[key]) report[key] = measureRGB(shots.standard[key], png)
    }
    if (mode === 'no-occlusion')
      report.occlusionDelta = Object.fromEntries(
        ['stones', 'reach'].map((k) => [k, measureRGB(shots.hardware[k], shots[mode][k])]),
      )
    reports.push(report)
    await writeFile(join(out, 'report.json'), JSON.stringify(reports, null, 2) + '\n')
    console.log(
      mode,
      report.device.api,
      report.warm.raster,
      report.warm.drawn,
      report.warm.resident,
      'pages',
      report.calls,
      'draws',
      report.stones.mean,
      'mean diff',
      errors.length,
      'errors',
    )
    assert.deepEqual(errors, [])
    assert.equal(report.warm.failed, 0)
    assert.equal(report.warm.missing, 0)
    assert.equal(report.warm.pending, 0)
    assert.ok(report.warm.clusters > report.cold.clusters)
    assert.ok(report.warm.received > report.cold.received)
    assert.ok(report.stones.sigma > 12)
    assert.ok(ranges.length > 0 && ranges.every((status) => status === 206))
    if (mode === 'hardware') {
      assert.ok(report.stones.mean < 0.5 && report.reach.mean < 0.5)
      assert.ok(report.capture.mean < 0.5 && report.capture.p99 <= 3)
      if (report.device.compute)
        assert.ok(measureRGB(shots.hardware.stones, shots.hardware.clusters).mean > 1)
    }
    if (mode === 'hybrid') assert.ok(report.stones.mean < 1 && report.reach.mean < 1, 'hybrid drift')
    if (report.occlusionDelta)
      for (const r of Object.values(report.occlusionDelta))
        assert.ok(r.mean < 0.15 && r.p99 <= 2, 'occlusion drift')
    if (mode === 'webgl' || mode === 'reverse') assert.ok(report.warm.reason)
    if (process.env.NATIVE_GPU === '1') {
      assert.ok(!report.device.software && !report.device.fallback)
      assert.equal(report.device.api, mode === 'webgl' ? 'WebGL 2' : 'WebGPU')
    }
    if (['reverse', 'webgl', 'standard'].includes(mode)) {
      assert.equal(report.warm.raster, 'standard')
      assert.equal(report.counts.drawIndirect, undefined)
    } else if (report.device.compute) {
      assert.ok(report.counts.drawIndirect > 0)
      assert.ok(report.counts.dispatchWorkgroupsIndirect > 0)
      assert.ok(report.counts['MeshletDrawingPipeline Cluster Cull'] > 0)
      if (mode === 'no-occlusion') assert.equal(report.counts['MeshletDrawingPipeline HZB'], undefined)
      else assert.ok(report.counts['MeshletDrawingPipeline HZB'] > 0)
      if (mode === 'hybrid') assert.ok(report.counts['VisibilityBufferDrawingPipeline Rasterize'] > 0)
      else assert.equal(report.counts['VisibilityBufferDrawingPipeline Rasterize'], undefined)
      assert.ok(report.warm.drawn > 0)
    }
  }
  if (process.argv.includes('--studio')) await checkPausedStudio(browser, url)
})

// Paused editing must complete the meshlet upload without advancing the shot.
async function checkPausedStudio(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1420, height: 980 }, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', (e) => {
    console.error(e.message)
    errors.push(e.message)
  })
  page.on('console', (m) => {
    if (
      m.type() === 'error' ||
      /GPUValidationError|GPU 타이머|GL_INVALID|shader error/i.test(m.text())
    ) {
      console.error(m.text().slice(0, 450))
      errors.push(m.text().slice(0, 450))
    }
  })
  try {
    await page.goto(
      url + '/examples/studio/index.html?world=08-romsdalen.json&standardDepth&bookmark=stones',
    )
    await page.waitForFunction(() => document.title.includes('Romsdalen'))
    const idle = () => page.locator('.loading').waitFor({ state: 'hidden' })
    await idle()
    const toggle = page.getByRole('checkbox', { name: '가상화 지오메트리 · 바위' })
    if (!(await page.locator('details.passes summary').isVisible())) await page.keyboard.press('i')
    if (!(await toggle.isVisible())) await page.locator('details.passes summary').click()
    await toggle.check()
    const mode = page.getByRole('combobox', { name: '래스터 방식' })
    await mode.waitFor()
    await page.locator('canvas').focus()
    await page.keyboard.press('Backquote')
    const check = async (s) => {
      await page.waitForFunction(
        (s) => document.querySelector('.metrics')?.textContent.includes('가상화 · ' + s),
        s,
      )
      await idle()
    }
    await check('hardware')
    const debug = page.getByRole('checkbox', { name: '클러스터 색상' })
    await debug.check()
    await idle()
    await page.waitForFunction(() =>
      /GPU 집계 [1-9]/.test(document.querySelector('.metrics')?.textContent),
    )
    await page.screenshot({ path: join(out, 'studio.png') })
    assert.match(await page.locator('.metrics').innerText(), /정지/)
    await mode.selectOption('hybrid')
    await check('hybrid')
    await mode.selectOption('standard')
    await check('standard')
    await toggle.uncheck()
    await page.waitForFunction(
      () => !document.querySelector('.metrics')?.textContent.includes('가상화 ·'),
    )
    await idle()
    assert.deepEqual(errors, [])
    console.log('Studio pass')
  } finally {
    await page.close()
  }
}
