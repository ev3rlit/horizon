import assert from 'node:assert/strict'
import { browserTest } from './browser.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'

await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|Invalid ShaderModule|TSL:/.test(m.text()))
      errors.push(m.text().slice(0, 300))
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/packages/engine/src/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const { catalog } = await import('/examples/studio/host/catalog.ts')
    const gpu = await ThreeRenderer.create(document.querySelector('canvas'), gl)
    gpu.resize(960, 540)
    const engine = new Runtime(gpu, generate)
    window.check = async (id, setting) => {
      const w = JSON.parse(catalog[id + '.json'])
      w.render.materialStreaming = setting
      if (!(await engine.load(JSON.stringify(w), true))) throw Error('Load cancelled')
      engine.draw(engine.frameAt(0))
      // WebGL can discard its drawing buffer on presentation.
      const image = document.querySelector('canvas').toDataURL().split(',')[1]
      await gpu.submitted()
      return { stats: gpu.materialStats, image, mem: gpu.memory.texturesSize / 2 ** 20 }
    }
    window.finish = () => engine.dispose()
  }, process.argv.includes('--gl'))
  for (const world of ['06-namib', '05-landmannalaugar', '08-romsdalen']) {
    const run = (setting) => page.evaluate(([w, s]) => window.check(w, s), [world, setting])
    const before = await run(false)
    const auto = await run(undefined)
    const small = await run({ budgetMiB: 4 })
    assert.equal(before.stats, undefined)
    assert.ok(auto.stats.fields > 0 && small.stats.reduced > 0 && small.stats.reserved <= 4 * 2 ** 20)
    const diff = measureRGB(Buffer.from(before.image, 'base64'), Buffer.from(auto.image, 'base64'))
    console.log(world, auto.stats.fields, small.stats.reduced, before.mem, auto.mem, small.mem, diff)
    assert.ok(diff.sigma > 10 && diff.mean < 0.5)
    assert.ok(small.mem < auto.mem)
    assert.deepEqual(errors.slice(0, 3), [])
  }
  await page.evaluate(() => window.finish())
})
