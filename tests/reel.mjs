import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { browserTest } from './browser.mjs'
const width = 1280,
  height = 600,
  fps = 24,
  seconds = 6
const dir = 'artifacts/reel'
await mkdir(dir, { recursive: true })
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width, height } })
  const errors = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url + '/tests/bench.html?world=01-boreal.json')
  const worlds = await page.evaluate(async () => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime, compile } = await import('/src/engine/index.ts')
    const { catalog } = await import('/src/host/catalog.ts')
    const canvas = document.querySelector('canvas')
    const renderer = await ThreeRenderer.create(canvas)
    renderer.resize(innerWidth, innerHeight)
    const runtime = new Runtime(renderer, async (world) => compile(world))
    Object.assign(window, { runtime, catalog, canvas })
    return ['01-boreal.json', '02-solace.json']
  })
  let frame = 0
  for (const id of worlds) {
    await page.evaluate((id) => runtime.load(catalog[id]), id)
    for (let i = 0; i < seconds * fps; i++) {
      const t = (1.5 * i) / fps
      const jpg = await page.evaluate((time) => {
        runtime.clock.seek(time)
        runtime.draw()
        return canvas.toDataURL('image/jpeg', 0.98).split(',')[1]
      }, t)
      assert.deepEqual(errors, [])
      if (i % fps === 0) console.log(id, t, frame)
      await writeFile(dir + '/' + String(frame++).padStart(4, '0') + '.jpg', Buffer.from(jpg, 'base64'))
    }
  }
  await page.evaluate(() => runtime.dispose())
  console.log('Rendered', frame, 'frames')
})
