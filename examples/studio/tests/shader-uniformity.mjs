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
  await page.goto(url + '/examples/studio/tests/bench.html')
  const report = await page.evaluate(async () => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/packages/engine/src/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const { catalog } = await import('/examples/studio/host/catalog.ts')
    const { romsdalenScans, surveyViews } = await import('/examples/studio/host/geology.ts')
    const { matterhornPass } = await import('/examples/studio/host/matterhorn-rocks.ts')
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
    let maxSampled = 0,
      shadows = 0,
      relief = 0,
      streamed = 0
    try {
      // Exercise the extra cloud atlas alongside the array layers, the
      // contact height field and both full survey and compact surfaces.
      const layered = { 'layered-survey': '08-romsdalen.json', 'layered-lake': '09-matterhorn.json' }
      for (scene of [...worlds, 'cinematic', ...Object.keys(layered), 'pass', 'indexed']) {
        const cinema = scene === 'cinematic'
        const pass = scene === 'pass' || scene === 'indexed'
        const world = JSON.parse(
          pass
            ? matterhornPass(catalog['09-matterhorn.json'], scene === 'indexed' ? 'indexed' : 'virtual')
            : catalog[cinema ? '08-romsdalen.json' : (layered[scene] ?? scene)],
        )
        world.render.terrainCells = cinema ? 192 : 128
        if (layered[scene]) {
          Object.assign(world.render.passes, {
            layeredMaterials: true,
            gravelRelief: true,
            cloudOcclusion: true,
            cloudDetail: true,
            rockFissures: true,
          })
        }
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
        const bookmark = pass ? 'wall' : cinema ? 'outcrop' : undefined
        if (!(await engine.load(JSON.stringify(world), bookmark ? { bookmark } : false)))
          throw Error('Cannot load ' + scene)
        if (bookmark) {
          const frame = world.bookmarks.find((v) => v.id === bookmark).frame
          await engine.capture({ frame, manual: true })
        } else {
          engine.seekFrame(72)
          engine.draw()
        }
        await renderer.submitted()
      }
      for (const [code, { scene, device }] of shaders) {
        const sampled = code.match(/\bvar\s+\w+\s*:\s*texture_(?!storage)/g)?.length ?? 0
        maxSampled = Math.max(maxSampled, sampled)
        if (sampled > 16) failures.push([scene, 'sampled textures', sampled])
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
        maxSampled,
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
    'worlds, cinematic, layered and pass variants',
    {
      shadows: report.shadows,
      relief: report.relief,
      cinematic: report.streamed,
      maxSampled: report.maxSampled,
    },
  )
  assert.equal(report.device.api, 'WebGPU')
  if (process.env.NATIVE_GPU === '1') assert.ok(!report.device.software)
  assert.ok(report.shadows > 0 && report.relief > 0 && report.streamed > 0)
  assert.ok(report.maxSampled > 0 && report.maxSampled <= 16)
  assert.deepEqual(report.failures, [])
  assert.deepEqual(errors, [])
})
