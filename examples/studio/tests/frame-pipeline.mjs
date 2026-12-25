import { browserTest } from './browser.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'

const output = process.env.OUT ?? 'artifacts/frame-pipeline'
await mkdir(output, { recursive: true })
function checkSurface(p) {
  assert.equal(p.geometryDraws, 1)
  assert.deepEqual(p.hdr, [4, 0.5, 0.125, 1])
  assert.equal(p.sameOutput, true, 'Double output conversion')
  assert.deepEqual(p.fallback.passes, ['visibility', 'opaque-depth', 'show-depth'])
  assert.ok(Math.abs(p.fallback.plane - Math.round((255 * Math.log(5)) / Math.log(21))) <= 1)
  assert.equal(p.fallback.sky, 255)
  assert.deepEqual(p.surface, [0, 0, 1, 2])
  for (const [x, y, shadow, band] of [p.initial, p.rebased, p.cut]) {
    // Both IEEE signs of exact zero are stationary.
    assert.ok(x === 0 && y === 0)
    assert.equal(shadow, 0.375)
    assert.equal(band, 2)
  }
  // 90-degree lens at 4 m. A (+0.25,-0.125) m translation spans
  // (-1/32,-1/64) of the viewport in top-left UV coordinates.
  assert.ok(Math.abs(p.moved[0] + 1 / 32) < 0.00002)
  assert.ok(Math.abs(p.moved[1] + 1 / 64) < 0.00002)
  assert.ok(Math.abs(p.depth - (p.reversed ? 4 / 99 : 95 / 99)) < 1e-6)
  assert.equal(p.clear, p.reversed ? 0 : 1)
}

async function worldProbe(page, gl, id, dir) {
  await page.evaluate(async (id) => {
    const { catalog } = await import('/examples/studio/host/catalog.ts')
    const source = catalog[id + '.json']
    const start = id.startsWith('08-') ? { bookmark: 'stones' } : { frame: 0 }
    if (!(await engine.load(source, start))) throw Error('load ' + id)
    window.source = source
  }, id)
  const report = {}
  const images = {}
  async function shot(name, view, level = 0, plain = false) {
    const { png, ...meta } = await page.evaluate(
      async ({ view, level, plain, name }) => {
        const world = JSON.parse(source)
        if (plain) world.render.bloom = 0
        if (!engine.update(JSON.stringify(world))) throw Error('live update')
        renderer.setDebugView(view, level)
        engine.draw()
        const graph = renderer.frameGraph
        const stats = renderer.stats
        const png = canvas.toDataURL().split(',')[1]
        if (name === 'depth-3') {
          let ms = null
          for (let i = 0; i < 3 && ms === null && renderer.timer.supported; i++)
            ms = await renderer.timer.sample(() => engine.draw(), true)
          return {
            png,
            graph,
            stats,
            ms,
            labels: renderer.timer.labels,
            spans: renderer.timer.window?.spans,
            timestamp: renderer.timer.supported,
            invalid: renderer.timer.invalid,
            api: renderer.backend,
          }
        }
        return { png, graph, stats }
      },
      { view, level, plain, name },
    )
    images[name] = Buffer.from(png, 'base64')
    await writeFile(dir + '/' + id + '-' + name + '.png', images[name])
    report[name] = meta
    return meta.graph.passes
  }
  const hdr = id.startsWith('08-')
    ? ['visibility', 'scene-hdr', 'river-refraction']
    : ['visibility', 'scene-hdr']
  assert.deepEqual(await shot('color', 'color'), [...hdr, 'bloom-resolve'])
  assert.deepEqual(
    await shot('no-bloom', 'color', 0, true),
    id.startsWith('08-') ? [...hdr, 'resolve'] : ['visibility', 'scene-direct'],
  )
  assert.deepEqual(await shot('depth-3', 'depth', 3), [
    'visibility',
    'opaque-mrt',
    'depth-1',
    'depth-2',
    'depth-3',
    'show-depth',
  ])
  const timing = report['depth-3']
  if (timing.timestamp)
    assert.ok(timing.invalid ? timing.ms === null : timing.ms > 0, 'unreported timer failure')
  if (timing.api === 'WebGPU' && timing.timestamp) {
    const labels = timing.labels
    assert.ok(timing.ms > 0 && labels?.length && labels.length === timing.spans?.length)
    for (const name of ['opaque-mrt', 'depth-1', 'depth-2', 'depth-3'])
      assert.ok(labels.includes(name), JSON.stringify(labels))
  }
  for (const view of ['depth', 'normal', 'shadow', 'material', 'lod', 'velocity']) {
    assert.deepEqual(await shot(view, view), ['visibility', 'opaque-mrt', 'show-' + view])
    assert.ok(measureRGB(images.color, images[view]).mean > 5, 'unchanged ' + view)
  }
  assert.ok(measureRGB(images.depth, images['depth-3']).max > 0)
  const captured = await page.evaluate(async () => {
    const bytes = await engine.capture({ frame: Math.round(engine.clock.time * 24), manual: true })
    const encoded = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onerror = () => reject(reader.error)
      reader.onload = () => resolve(reader.result.split(',')[1])
      reader.readAsDataURL(new Blob([bytes]))
    })
    return { encoded, passes: renderer.frameGraph.passes, view: renderer.debugView }
  })
  const png = Buffer.from(captured.encoded, 'base64')
  await writeFile(dir + '/' + id + '-export.png', png)
  assert.equal(captured.view, 'velocity')
  assert.equal(captured.passes.at(-1), 'show-velocity')
  report.exportDelta = compare(images.color, png)

  const counts = await page.evaluate(() => {
    const counts = []
    for (let i = 0; i < 4; i++) {
      renderer.resize(387, 163)
      renderer.setDebugView('depth', 3)
      engine.draw()
      renderer.resize(769, 321)
      renderer.setDebugView('normal')
      engine.draw()
      renderer.setDebugView('color')
      engine.draw()
      counts.push([renderer.frameGraph.slots, renderer.memory.textures, renderer.memory.geometries])
    }
    return counts
  })
  report.counts = counts
  for (const count of counts.slice(1)) assert.deepEqual(count, counts[0])
  await shot('restored', 'color')
  report.restoreDelta = compare(images.color, images.restored)
  return report
}

async function budgetProbe(forceWebGL) {
  const { ThreeRenderer } = await import('/src/three/renderer.ts')
  const { Runtime } = await import('/packages/engine/src/index.ts')
  const { generate } = await import('/src/host/worker.ts')
  const { catalog } = await import('/examples/studio/host/catalog.ts')
  const canvas = document.createElement('canvas')
  const limit = 4 * 1024 * 1024
  const renderer = await ThreeRenderer.create(canvas, { forceWebGL, previewTargetBudgetBytes: limit })
  const engine = new Runtime(renderer, generate)
  try {
    renderer.resize(1920, 800)
    if (!(await engine.load(catalog['00-rime.json']))) throw Error('budget probe')
    renderer.setDebugView('normal')
    engine.draw()
    const preview = [canvas.width, canvas.height]
    const budget = renderer.targetBudget
    const tracked = renderer.memory
    const png = await engine.capture({ frame: 0, quality: 'reference' })
    const image = await createImageBitmap(new Blob([png]))
    const reference = [image.width, image.height]
    image.close()
    const restored = [canvas.width, canvas.height, renderer.frameGraph.passes.at(-1)]
    const after = renderer.memory
    renderer.setDebugView('color')
    renderer.resize(25, 25)
    engine.draw()
    return { preview, budget, reference, restored, tracked, after, small: renderer.frameGraph.passes }
  } finally {
    await engine.dispose()
  }
}

await browserTest(async (browser, url) => {
  for (const gl of [false, true]) {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (
        m.type() === 'error' ||
        /GPUValidationError|GL_INVALID|shader error|WebGPU validation/i.test(m.text())
      ) {
        errors.push(m.text().slice(0, 1000))
        console.error(errors.at(-1))
      }
    })
    const dir = output + '/' + (gl ? 'webgl' : 'webgpu')
    await mkdir(dir, { recursive: true })
    const report = { errors }
    try {
      await page.goto(url + '/examples/studio/tests/bench.html')
      Object.assign(
        report,
        await page.evaluate(async (gl) => {
          const { depthProbe } = await import('/examples/studio/tests/depth-pyramid-probe.mjs')
          return depthProbe(gl)
        }, gl),
      )
      if (process.env.NATIVE_GPU === '1') {
        assert.equal(report.device.api, gl ? 'WebGL 2' : 'WebGPU')
        assert.equal(report.device.software, false)
      }
      assert.equal(report.results.length, 16)
      assert.deepEqual(errors, [])
      console.log(
        report.device.api,
        'depth pixels',
        report.results.reduce((n, r) => n + r.checked, 0),
      )
      report.surface = []
      for (const reversed of [false, true]) {
        const probe = await page.evaluate(
          async ([gl, reversed]) => {
            const { surfaceProbe } = await import('/examples/studio/tests/surface-probe.mjs')
            return surfaceProbe(gl, reversed)
          },
          [gl, reversed],
        )
        report.surface.push(probe)
        checkSurface(probe)
      }
      await page.evaluate(async (gl) => {
        const { ThreeRenderer } = await import('/src/three/renderer.ts')
        const { Runtime } = await import('/packages/engine/src/index.ts')
        const { generate } = await import('/src/host/worker.ts')
        // Do not reuse the disposed probe's canvas or its GL context.
        const canvas = document.createElement('canvas')
        const renderer = await ThreeRenderer.create(canvas, gl)
        renderer.resize(769, 321)
        Object.assign(window, { canvas, renderer, engine: new Runtime(renderer, generate) })
      }, gl)
      for (const id of ['00-rime', '08-romsdalen']) {
        report[id] = await worldProbe(page, gl, id, dir)
        assert.deepEqual(errors, [])
        console.log(report.device.api, id, 'export, views, lifetime, restore', report[id].restoreDelta)
      }
      await page.evaluate(() => engine.dispose())
      report.budget = await page.evaluate(budgetProbe, gl)
      const { preview, budget, reference, restored, tracked, after, small } = report.budget
      assert.ok(preview[0] < 1920 && preview[1] < 800 && preview[0] / preview[1] > 2.38)
      assert.equal(budget.limit, 4194304)
      assert.ok(budget.total <= budget.limit && budget.total > budget.limit * 0.98)
      assert.ok(tracked.total > 0 && tracked.texturesSize > 0 && tracked.attributesSize > 0)
      assert.ok(
        after.texturesSize <= tracked.texturesSize + budget.limit,
        'export targets still resident',
      )
      assert.deepEqual(reference, [2592, 1080])
      assert.deepEqual(restored, [...preview, 'show-normal'])
      assert.deepEqual(small, ['visibility', 'scene-direct'])
      assert.deepEqual(errors, [])
    } finally {
      await writeFile(dir + '/report.json', JSON.stringify(report, null, 2))
      await page.close()
    }
  }
})
