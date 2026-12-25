import { browserTest } from './browser.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { compare } from '../../../tests/pixels.mjs'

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
  await page.goto(url + '/examples/studio/tests/bench.html')
  const device = await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime, evaluate } = await import('/packages/engine/src/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const { catalog } = await import('/examples/studio/host/catalog.ts')
    const canvas = document.querySelector('canvas')
    const renderer = await ThreeRenderer.create(canvas, gl)
    renderer.resize(innerWidth, innerHeight)
    window.partialReads = []
    if (renderer.device.api === 'WebGL 2') {
      const ctx = canvas.getContext('webgl2')
      if (renderer.device.software) {
        // Exercise the GL binding guard with a separate read framebuffer
        // and a pack buffer. The main render is allowed to continue only
        // after both targets have been put back.
        const { finishSoftwareBatch } = await import('/src/three/diagnostics.ts')
        const draw = ctx.getParameter(ctx.DRAW_FRAMEBUFFER_BINDING)
        const read = ctx.getParameter(ctx.READ_FRAMEBUFFER_BINDING)
        const pack = ctx.getParameter(ctx.PIXEL_PACK_BUFFER_BINDING)
        const fb = ctx.createFramebuffer()
        const pbo = ctx.createBuffer()
        if (!fb || !pbo) throw Error('캡처 검사 버퍼를 만들 수 없습니다.')
        try {
          ctx.bindFramebuffer(ctx.READ_FRAMEBUFFER, fb)
          ctx.bindBuffer(ctx.PIXEL_PACK_BUFFER, pbo)
          finishSoftwareBatch(ctx)
          if (
            ctx.getParameter(ctx.READ_FRAMEBUFFER_BINDING) !== fb ||
            ctx.getParameter(ctx.DRAW_FRAMEBUFFER_BINDING) !== draw ||
            ctx.getParameter(ctx.PIXEL_PACK_BUFFER_BINDING) !== pbo ||
            ctx.getError() !== ctx.NO_ERROR
          )
            throw Error('캡처 경계에서 GL 상태를 복원하지 못했습니다.')
        } finally {
          ctx.bindFramebuffer(ctx.READ_FRAMEBUFFER, read)
          ctx.bindBuffer(ctx.PIXEL_PACK_BUFFER, pack)
          ctx.deleteFramebuffer(fb)
          ctx.deleteBuffer(pbo)
        }
      }
      const pixels = ctx.readPixels.bind(ctx)
      ctx.readPixels = (...args) => {
        if (args[2] === 1 && args[3] === 1) window.partialReads.push([canvas.width, canvas.height])
        return pixels(...args)
      }
    }
    const exportFrame = renderer.capture.bind(renderer)
    // Count actual submissions, including an optional redraw to recover
    // the viewport. Never infer this from the last frame's draw-call stats.
    renderer.capture = (stage, frame, restore, size) => {
      window.submissions = 0
      const probe = {
        draw(f) {
          window.submissions++
          stage.draw(f)
        },
      }
      return exportFrame(probe, frame, restore, size)
    }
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
  const software = device.api === 'WebGL 2' && device.software
  const checkReads = async (...expected) => {
    const reads = await page.evaluate(() => partialReads.splice(0))
    assert.deepEqual(reads, software ? expected : [])
    return reads
  }
  const capture = async (frame, quality = 'preview') =>
    Buffer.from(
      await page.evaluate(({ frame, quality }) => exportPng({ frame, quality }), { frame, quality }),
      'base64',
    )
  for (const [id, index] of [
    ['00-rime', 0],
    ['01-boreal', 240],
    ['02-solace', 192],
    ['03-krossa', 0],
    ['04-stokksnes', 0],
    ['05-landmannalaugar', 156],
    ['06-namib', 0],
    ['07-jungfrau', 0],
    ['08-romsdalen', 216],
  ]) {
    const before = await page.evaluate(async (id) => {
      await runtime.load(catalog[id + '.json'])
      runtime.seekFrame(81)
      runtime.setFly(true)
      runtime.manual.look(4, 8)
      runtime.draw()
      return snapshot()
    }, id)
    await checkReads()
    const small = await capture(index)
    assert.equal(await page.evaluate(() => submissions), 2)
    const beforeReads = await checkReads([720, 300])
    const file = await capture(index, 'reference')
    assert.equal(await page.evaluate(() => submissions), 2)
    const reads = await checkReads([720, 300], [2592, 1080])
    const stats = compare(file, file)
    assert.equal(stats.width, 2592)
    assert.equal(stats.height, 1080)
    const restored = compare(small, await capture(index))
    assert.equal(restored.width, 720)
    assert.equal(restored.height, 300)
    assert.equal(await page.evaluate(() => snapshot()), before)
    await writeFile(output + '/' + id + '.png', file)
    console.log(id, index, stats, restored)
    const afterReads = await checkReads([720, 300])
    shots.push({ id, index, stats, restored, beforeReads, reads, afterReads })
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
  await checkReads()
  const direct = await capture(240)
  await checkReads([288, 120])
  assert.equal(await page.evaluate(() => submissions), 1)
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
  assert.deepEqual(JSON.parse(running), JSON.parse(state))
  // Read the actual last playback output at t=sum(1/24), not a forced seek.
  const played = Buffer.from(
    await page.evaluate(() => {
      runtime.draw()
      return canvas.toDataURL().split(',')[1]
    }),
    'base64',
  )
  const playback = compare(direct, played)
  await checkReads()
  console.log('live vs frame 240', playback)
  const preview = await page.evaluate(async () => {
    runtime.setFly(true)
    runtime.manual.look(4, 8)
    runtime.draw()
    const live = canvas.toDataURL().split(',')[1]
    const free = await exportPng({ frame: 240, manual: true })
    const same = window.submissions
    const track = await exportPng({ frame: 240 })
    return { live, free, track, same, different: window.submissions }
  })
  const readback = {
    current: preview.same,
    restore: preview.different,
    live: compare(Buffer.from(preview.live, 'base64'), Buffer.from(preview.free, 'base64')),
    path: compare(direct, Buffer.from(preview.track, 'base64')),
  }
  assert.equal(readback.current, 1)
  assert.equal(readback.restore, 2)
  await checkReads([288, 120], [288, 120])
  console.log('preview vs live and track', readback)
  // Isolate the terrain grid with a fixed gate, bloom and lens. The near
  // contact at frame 3 is where the CPU projection test found its largest jump.
  const contact = await page.evaluate(async () => {
    const { quality } = await import('/packages/engine/src/index.ts')
    const w = JSON.parse(catalog['00-rime.json'])
    renderer.resize(1920, 800)
    await runtime.load(JSON.stringify(w))
    runtime.seekFrame(3)
    const read = () => canvas.toDataURL('image/png').split(',')[1]
    runtime.draw()
    const before = read()
    const sizes = []
    for (const mode of ['draft', 'full']) {
      const next = quality(runtime.world, mode)
      if (next.render.terrainCells !== 384 || !runtime.update(JSON.stringify(next)))
        throw new Error('미리보기 설정이 형상을 변경했습니다.')
      runtime.draw()
      sizes.push([canvas.width, canvas.height])
    }
    if (!runtime.update(JSON.stringify(w))) throw new Error('렌더 설정 복구 실패')
    runtime.draw()
    const after = read()
    w.render.terrainCells = 192
    await runtime.load(JSON.stringify(w), true)
    return { before, after, coarse: read(), sizes, frame: 3 }
  })
  const fine = Buffer.from(contact.before, 'base64')
  const coarse = Buffer.from(contact.coarse, 'base64')
  const terrain = {
    frame: contact.frame,
    sizes: contact.sizes,
    restore: compare(fine, Buffer.from(contact.after, 'base64')),
    differentGrid: compare(fine, coarse, 255, 255),
  }
  assert.deepEqual(contact.sizes, [
    [960, 400],
    [1920, 800],
  ])
  assert.ok(terrain.differentGrid.mean > 0.5)
  await writeFile(output + '/terrain-192.png', coarse)
  await writeFile(output + '/terrain-384.png', fine)
  console.log('terrain grid and quality restore', terrain)
  await checkReads()
  await page.evaluate(() => runtime.dispose())
  assert.deepEqual(errors, [])
  await writeFile(
    output + '/results.json',
    JSON.stringify(
      {
        device,
        shots,
        playback,
        readback,
        terrain,
        state: JSON.parse(state),
        running: JSON.parse(running),
      },
      null,
      2,
    ) + '\n',
  )
})
