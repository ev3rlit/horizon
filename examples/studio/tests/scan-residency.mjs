// A new browser context starts far away. Verify actual image and binary
// requests as well as the renderer's allocation after repeated reversals.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { browserTest } from './browser.mjs'

const predictive = process.argv.includes('--predictive')
const out = process.env.OUT ?? 'artifacts/matterhorn/pass/' + (predictive ? 'predictive' : 'adaptive')
await mkdir(out, { recursive: true })
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
  const requests = [],
    errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|Invalid ShaderModule|TSL:/.test(m.text()))
      errors.push(m.text().slice(0, 500))
  })
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (
      path.startsWith('/examples/studio/assets/virtual/') &&
      /\.(bin|png|jpg)$/.test(path) &&
      ['image', 'fetch'].includes(r.resourceType())
    )
      requests.push(path.split('/').at(-1))
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  const device = await page.evaluate(async (predictive) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/packages/engine/src/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const { catalog } = await import('/examples/studio/host/catalog.ts')
    const { matterhornPass } = await import('/examples/studio/host/matterhorn-rocks.ts')
    const gpu = await ThreeRenderer.create(document.querySelector('canvas'), false, true)
    gpu.resize(1280, 720)
    const engine = new Runtime(gpu, generate)
    const world = matterhornPass(
      catalog['09-matterhorn.json'],
      'virtual',
      false,
      predictive ? 'predictive' : 'auto',
    )
    if (!(await engine.load(world, { bookmark: 'aerial' }))) throw Error('Load cancelled')
    window.rockCheck = { gpu, engine }
    return gpu.device
  }, predictive)
  assert.equal(device.api, 'WebGPU')
  assert.equal(device.software, false)
  const trace = []
  const view = async (id, tier) => {
    const result = await page.evaluate(async (id) => {
      const { gpu, engine } = window.rockCheck
      const off = id === 'away'
      if (!off && !engine.recall(id)) throw Error('Unknown camera')
      const frame = engine.frameAt(720)
      const eye = frame.pose.eye
      frame.pose = { ...frame.pose, target: eye.map((v, i) => 2 * v - frame.pose.target[i]) }
      const start = performance.now()
      let arrivalMs = null,
        peak = 0
      for (let i = 0; i < 360; i++) {
        engine.draw(off ? frame : undefined)
        await gpu.submitted()
        const { scans, pending, missing, failed } = gpu.virtualGeometry
        if (failed) throw Error('Failed stream')
        const bytes = gpu.memory.texturesSize
        peak = Math.max(peak, bytes)
        if (arrivalMs === null && scans.every((s) => !s.texture.pending))
          arrivalMs = performance.now() - start
        if (i > 2 && !pending && !missing)
          return { id, tiers: scans.map((s) => s.texture.tier), bytes, peak, arrivalMs }
        await new Promise(requestAnimationFrame)
      }
      throw Error('Residency did not settle')
    }, id)
    result.requests = requests.splice(0)
    trace.push(result)
    console.log(
      id,
      result.tiers,
      (result.bytes / 2 ** 20).toFixed(2),
      result.arrivalMs.toFixed(1),
      result.requests,
    )
    assert.deepEqual(result.tiers, [tier, tier])
    return result
  }
  const cold = await view('aerial', 'far')
  assert.equal(cold.requests.length, 4)
  assert.ok(cold.requests.every((name) => /-(base.png|surface.rgba.bin)$/.test(name)))
  const mid = await view('turn', 'multiscale')
  assert.equal(mid.requests.length, 2)
  assert.ok(mid.requests.every((name) => name.endsWith('-detail.r8.bin')))
  const near = await view('ledge', 'original')
  assert.equal(near.requests.length, 6)
  assert.ok(near.requests.every((name) => name.endsWith('.jpg')))
  for (let n = 0; n < 2; n++) {
    const far = await view('aerial', 'far')
    assert.ok(Math.abs(far.bytes - cold.bytes) < 1024)
    const close = await view('grain', 'original')
    assert.ok(Math.abs(close.bytes - near.bytes) < 1024)
  }
  const off = await view('away', 'off')
  for (const [row, mb] of [
    [near, 224],
    [mid, 24],
    [cold, 40 / 3],
    [off, 0],
  ])
    assert.ok(Math.abs((row.bytes - off.bytes) / 2 ** 20 - mb) < 0.1)
  assert.ok(
    trace.every((row) => row.peak <= near.bytes + (predictive ? mid.bytes - off.bytes : 0) + 1024),
  )
  await page.evaluate(() => window.rockCheck.engine.dispose())
  await page.close()
  assert.deepEqual(errors, [])
  await writeFile(out + '/residency.json', JSON.stringify(trace, null, 2) + '\n')
})
