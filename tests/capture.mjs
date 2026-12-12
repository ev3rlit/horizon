import { browserTest } from './browser.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { compare } from './pixels.mjs'

const output = process.env.OUT ?? 'artifacts/capture'
await mkdir(output, { recursive: true })
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width: 720, height: 300 }, deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
      errors.push(m.text().slice(0, 300))
  })
  await page.goto(url + '/tests/bench.html')
  const device = await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime, evaluate } = await import('/src/engine/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const { catalog } = await import('/src/host/catalog.ts')
    const canvas = document.querySelector('canvas')
    const renderer = await ThreeRenderer.create(canvas, gl)
    renderer.resize(innerWidth, innerHeight)
    const runtime = new Runtime(renderer, generate)
    Object.assign(window, { runtime, renderer, canvas, catalog })
    window.exportPng = async (opts) => {
      const bytes = await runtime.capture(opts)
      return new Promise((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.readAsDataURL(new Blob([bytes], { type: 'image/png' }))
      })
    }
    window.snapshot = () =>
      JSON.stringify({
        w: canvas.width,
        h: canvas.height,
        playing: runtime.clock.playing,
        current: evaluate(runtime.world, runtime.clock.time, runtime.manual?.pose()),
      })
    return renderer.device
  }, process.env.GL === '1')
  console.log(device.api, device.name)
  const shots = []
  const capture = async (frame, quality = 'preview') =>
    Buffer.from(
      await page.evaluate(({ frame, quality }) => exportPng({ frame, quality }), { frame, quality }),
      'base64',
    )
  for (const [id, index] of [
    ['00-rime', 0],
    ['01-boreal', 240],
    ['02-solace', 192],
  ]) {
    const before = await page.evaluate(async (id) => {
      await runtime.load(catalog[id + '.json'])
      runtime.seekFrame(81)
      runtime.setFly(true)
      runtime.manual.look(4, 8)
      runtime.draw()
      return snapshot()
    }, id)
    const small = await capture(index)
    const file = await capture(index, 'reference')
    const stats = compare(file, file)
    assert.equal(stats.width, 2592)
    assert.equal(stats.height, 1080)
    const restored = compare(small, await capture(index))
    assert.equal(restored.width, 720)
    assert.equal(restored.height, 300)
    assert.equal(await page.evaluate(() => snapshot()), before)
    await writeFile(output + '/' + id + '.png', file)
    console.log(id, index, stats, restored)
    shots.push({ id, index, stats, restored })
  }
  // Advance *and render* every frame, including the initial state. Smaller
  // terrain and raster keep the software backend regression affordable.
  const state = await page.evaluate(async () => {
    const w = JSON.parse(catalog['00-rime.json'])
    Object.assign(w.render, { terrainCells: 72, resolution: 0.4, bloom: 0 })
    w.rocks = w.rocks.slice(0, 1)
    w.rocks[0].count = 28
    await runtime.load(JSON.stringify(w))
    runtime.seekFrame(240)
    runtime.draw()
    return snapshot()
  })
  const direct = await capture(240)
  const running = await page.evaluate(async () => {
    runtime.seekFrame(0)
    runtime.clock.play()
    runtime.draw()
    for (let i = 1; i <= 240; i++) {
      runtime.clock.advance(1 / 24)
      runtime.draw()
      if (i % 8 === 0) await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    runtime.clock.playing = false
    return snapshot()
  })
  const time = JSON.parse(running).current.t
  assert.ok(Math.abs(time - JSON.parse(state).current.t) < 1e-10)
  // Read the actual last playback output at t=sum(1/24), not a forced seek.
  const played = Buffer.from(
    await page.evaluate(() => {
      runtime.draw()
      return canvas.toDataURL().split(',')[1]
    }),
    'base64',
  )
  const playback = compare(direct, played)
  console.log('live vs frame 240', playback)
  await page.evaluate(() => runtime.dispose())
  assert.deepEqual(errors, [])
  await writeFile(
    output + '/results.json',
    JSON.stringify(
      { device, shots, playback, state: JSON.parse(state), running: JSON.parse(running) },
      null,
      2,
    ) + '\n',
  )
})
