import { browserTest } from './browser.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const dir = new URL('../artifacts/matterhorn/nanite/', import.meta.url)
await mkdir(dir, { recursive: true })
const extra = process.argv.includes('--detail')
const modes = extra ? ['base', 'more', 'paired', 'full'] : ['base', 'rocks', 'pages', 'noBlades']
const order = [...modes, ...modes.slice().reverse()]
const tag = extra ? 'detail-' : ''
const prefixAt = (i) => tag + i + '-' + order[i]
if (!process.argv.includes('--summary')) await browserTest(run)
await report()

async function run(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 675 }, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (e) => {
    if (e.type() === 'error' || /GPUValidationError|shader error/i.test(e.text()))
      errors.push(e.text().slice(0, 240))
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  const dev = await page.evaluate(async () => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/packages/engine/src/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const { catalog } = await import('/examples/studio/host/catalog.ts')
    const gpu = await ThreeRenderer.create(document.querySelector('canvas'), false, true)
    gpu.resize(innerWidth, innerHeight)
    window.test = { gpu, engine: new Runtime(gpu, generate), source: catalog['09-matterhorn.json'] }
    return {
      ...gpu.device,
      atomicVec2: navigator.gpu.wgslLanguageFeatures?.has('atomic_vec2u_min_max') ?? false,
    }
  })
  console.log(browser.version(), dev.name, dev.samples)
  assert.ok(dev.api === 'WebGPU' && !dev.software)
  for (let i = 0; i < order.length; i++) {
    const mode = order[i]
    const out = await page.evaluate(async (mode) => {
      const { engine, gpu, source } = window.test
      const w = JSON.parse(source)
      if (mode === 'rocks' || mode === 'pages')
        w.render.virtualGeometry =
          mode === 'pages' ? { raster: 'direct', terrain: {} } : { raster: 'direct' }
      if (mode === 'more' || mode === 'paired')
        w.render.virtualGeometry = { raster: 'direct', terrain: { pages: 768 } }
      if (mode === 'full' || mode === 'paired') w.render.passes.compactAlpine = false
      if (mode === 'noBlades') w.render.passes.grassBlades = false
      const t0 = performance.now()
      if (!(await engine.load(JSON.stringify(w), { bookmark: 'pass' }))) throw Error('Load cancelled')
      await gpu.submitted()
      const out = { loadMs: performance.now() - t0, render: w.render, images: {}, data: {} }
      const draw = async (frame) => {
        engine.draw(frame)
        await gpu.submitted()
      }
      for (const view of ['pass', 'bay', 'walk']) {
        const frame = (i) => engine.frameAt(i * 12)
        if (view === 'walk') engine.seekFrame(0)
        else if (!engine.recall(view)) throw Error('Missing bookmark ' + view)
        for (let i = 0; i < 160; i++) {
          await draw()
          const vg = gpu.virtualGeometry
          if (
            i > 2 &&
            !vg?.pending &&
            !vg?.missing &&
            !vg?.failed &&
            (!w.render.virtualGeometry?.terrain || vg?.terrain)
          )
            break
          if (i === 159) throw Error(JSON.stringify(vg))
          await new Promise(requestAnimationFrame)
        }
        if (view !== 'walk') {
          engine.draw()
          out.images[view] = document.querySelector('canvas').toDataURL().split(',')[1]
          await gpu.submitted()
        }
        for (let i = 0; i < 12; i++) await draw()
        const records = []
        for (let i = 0; i < 60; i++) {
          const k = view === 'walk' ? frame(i) : undefined
          const before = performance.now()
          engine.draw(k)
          const submitted = performance.now()
          await gpu.submitted()
          records.push([
            performance.now() - before,
            submitted - before,
            gpu.stats.calls,
            gpu.stats.triangles,
          ])
        }
        out.data[view] = { records, vg: gpu.virtualGeometry }
      }
      return out
    }, mode)
    const prefix = prefixAt(i)
    for (const [v, im] of Object.entries(out.images)) {
      const b = Buffer.from(im, 'base64')
      await writeFile(new URL(prefix + '-' + v + '.png', dir), b)
      out.data[v].diff = measureRGB(await readFile(new URL(tag + '0-base-' + v + '.png', dir)), b)
    }
    delete out.images
    out.device = dev
    out.browser = browser.version()
    assert.deepEqual(errors, [])
    await writeFile(new URL(prefix + '.json', dir), JSON.stringify(out, null, 2))
    console.log(
      prefix,
      Math.round(out.loadMs),
      Object.entries(out.data).map(([k, v]) => [
        k,
        v.records
          .map((r) => r[0])
          .sort((a, b) => a - b)[29]
          .toFixed(1),
        v.diff?.mean.toFixed(3),
        v.records[0][2],
        v.vg?.raster,
        v.vg?.terrain?.triangles,
      ]),
    )
  }
  await page.evaluate(() => window.test.engine.dispose())
  await page.close()
}

// Recompute from the two raw runs without starting a browser with --summary.
async function report() {
  const read = async (i) => JSON.parse(await readFile(new URL(prefixAt(i) + '.json', dir), 'utf8'))
  const round = (n) => Number(n.toFixed(2))
  const result = {}
  for (const [i, mode] of modes.entries()) {
    const pair = await Promise.all([read(i), read(order.length - 1 - i)])
    assert.deepEqual(pair[0].render, pair[1].render)
    assert.deepEqual(pair[0].device, pair[1].device)
    const config = pair[0].render.virtualGeometry
    const row = { loadSeconds: round((pair[0].loadMs + pair[1].loadMs) / 2000) }
    for (const view of ['pass', 'bay', 'walk']) {
      const views = pair.map((run) => run.data[view])
      for (const { records, vg, diff } of views) {
        assert.equal(records.length, 60)
        assert.equal(vg?.raster, config?.raster)
        if (config?.terrain) assert.equal(vg?.terrain?.slots, config.terrain.pages ?? 512)
        if (view !== 'walk') assert.ok(diff.sigma > 12)
      }
      const samples = views.flatMap((v) => v.records.map((r) => r[0])).sort((a, b) => a - b)
      row[view] = {
        medianMs: round((samples[59] + samples[60]) / 2),
        p95Ms: round(samples[Math.ceil(samples.length * 0.95) - 1]),
      }
    }
    result[mode] = row
    console.log(mode, row)
  }
  await writeFile(new URL(tag + 'timings.json', dir), JSON.stringify(result, null, 2))
}
