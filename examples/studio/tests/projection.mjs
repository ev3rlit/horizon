import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { browserTest } from './browser.mjs'

// Exercise real stage replacement, including the water pass. Camera unit tests
// separately verify the exact matrix and parallel pick rays.
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width: 640, height: 400 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (
      m.type() === 'error' ||
      /GPUValidationError|GL_INVALID|Invalid ShaderModule|shader error/i.test(m.text())
    )
      errors.push(m.text().slice(0, 400))
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  const backend = await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/packages/engine/src/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const { catalog } = await import('/examples/studio/host/catalog.ts')
    const renderer = await ThreeRenderer.create(document.querySelector('canvas'), gl)
    renderer.resize(innerWidth, innerHeight)
    const world = JSON.parse(catalog['04-stokksnes.json'])
    world.render.terrainCells = 128
    world.render.bloom = 0
    world.camera = world.camera.map((k) => ({ ...k, eye: [0, 1300, 1100], target: [0, 0, 0] }))
    Object.assign(window, { engine: new Runtime(renderer, generate), world })
    return renderer.backend
  }, process.env.GL === '1')
  const frames = []
  for (const lens of [
    null,
    { kind: 'orthographic', height: 1800 },
    { kind: 'orthographic', height: 900 },
    null,
  ]) {
    const image = await page.evaluate(async (lens) => {
      if (lens) world.projection = lens
      else delete world.projection
      if (!(await engine.load(JSON.stringify(world), true))) throw Error('World did not load')
      engine.draw(engine.frameAt(0))
      return document.querySelector('canvas').toDataURL().split(',')[1]
    }, lens)
    const { data, width, height } = PNG.sync.read(Buffer.from(image, 'base64'))
    assert.deepEqual(errors, [])
    assert.deepEqual([width, height], [640, 400])
    assert.ok(new Set(data).size > 24, 'empty landscape')
    frames.push(data)
  }
  for (let i = 1; i < frames.length; i++) assert.ok(!frames[i].equals(frames[i - 1]), 'stale camera')
  assert.ok(frames[0].equals(frames[3]), 'perspective did not round trip')
  console.log(backend, 'perspective → orthographic → zoom → perspective passed')
  await page.close()
})
