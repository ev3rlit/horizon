import assert from 'node:assert/strict'
import { browserTest } from './browser.mjs'

// r187 disables WGSL's derivative uniformity diagnostic globally. Compile a
// second copy of each distinct fragment shader with the diagnostic restored.
// Never replace the live module or submit the validation copy for rendering.
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width: 720, height: 300 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|Invalid ShaderModule|TSL:/.test(m.text()))
      errors.push(m.text().slice(0, 600))
  })
  await page.goto(url + '/tests/bench.html')
  const report = await page.evaluate(async () => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/src/engine/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const { catalog } = await import('/src/host/catalog.ts')
    const { romsdalenScans, surveyViews } = await import('/src/host/geology.ts')
    const canvas = document.querySelector('canvas')
    const renderer = await ThreeRenderer.create(canvas)
    const engine = new Runtime(renderer, generate)
    renderer.resize(innerWidth, innerHeight)
    const shaders = new Map()
    let scene = ''
    const create = GPUDevice.prototype.createShaderModule
    GPUDevice.prototype.createShaderModule = function (desc) {
      if (desc.code.includes('@fragment') && !shaders.has(desc.code))
        shaders.set(desc.code, { scene, device: this })
      return create.call(this, desc)
    }
    const worlds = Object.keys(catalog).sort()
    const failures = []
    let shadows = 0,
      relief = 0,
      streamed = 0
    try {
      for (scene of [...worlds, 'cinematic']) {
        const cinema = scene === 'cinematic'
        const world = JSON.parse(catalog[cinema ? '08-romsdalen.json' : scene])
        world.render.terrainCells = cinema ? 192 : 128
        if (cinema) {
          world.render.virtualGeometry = {
            raster: 'direct',
            scans: romsdalenScans(),
            terrain: {},
            micro: {},
          }
          world.render.passes.riverFlow = true
          world.bookmarks.push(...surveyViews)
        }
        if (!(await engine.load(JSON.stringify(world), cinema ? { bookmark: 'outcrop' } : false)))
          throw Error('Cannot load ' + scene)
        if (cinema) {
          const frame = surveyViews.find((v) => v.id === 'outcrop').frame
          await engine.capture({ frame, manual: true })
        } else {
          engine.seekFrame(72)
          engine.draw()
        }
        await renderer.submitted()
      }
      for (const [code, { scene, device }] of shaders) {
        const strict = code.replace(/diagnostic\(\s*off\s*,\s*derivative_uniformity\s*\);/g, '')
        if (code.includes('textureSampleCompare')) shadows++
        if (code.includes('textureSampleGrad') && code.includes('break;')) relief++
        if (scene === 'cinematic') streamed++
        device.pushErrorScope('validation')
        let module, scope
        try {
          module = create.call(device, { code: strict })
        } finally {
          scope = device.popErrorScope()
        }
        const [info, error] = await Promise.all([module.getCompilationInfo(), scope])
        const issue = info.messages.find((m) => m.type === 'error')
        if (issue)
          failures.push([
            scene,
            issue.lineNum,
            issue.message,
            code.split('\n')[issue.lineNum - 1]?.trim().slice(0, 140),
          ])
        else if (error) failures.push([scene, error.message])
      }
      return {
        device: renderer.device,
        worlds: worlds.length,
        shaders: shaders.size,
        shadows,
        relief,
        streamed,
        failures,
      }
    } finally {
      GPUDevice.prototype.createShaderModule = create
      await engine.dispose()
    }
  })
  console.log(
    report.shaders,
    'unique fragment shaders across',
    report.worlds,
    'worlds and cinematic mode',
    { shadows: report.shadows, relief: report.relief, cinematic: report.streamed },
  )
  assert.equal(report.device.api, 'WebGPU')
  if (process.env.NATIVE_GPU === '1') assert.ok(!report.device.software)
  assert.ok(report.shadows > 0 && report.relief > 0 && report.streamed > 0)
  assert.deepEqual(report.failures, [])
  assert.deepEqual(errors, [])
})
