import { browserTest } from './browser.mjs'
import assert from 'node:assert/strict'

// Test only this page's local WebGL2 context. No global GPU flags or restarts.
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width: 480, height: 200 } })
  const errors = [],
    downloads = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().includes('WebGL Device Lost')) errors.push(msg.text())
  })
  page.on('download', (item) => downloads.push(item.suggestedFilename()))
  await page.goto(url + '/tests/bench.html?world=empty')
  const output = await page.evaluate(async () => {
    let saved
    window.astra = {
      platform: 'test',
      startupWorld: async () => null,
      saveWorld: async (_, json) => {
        saved = JSON.parse(json)
        return true
      },
    }
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Studio } = await import('/src/studio/controller.ts')
    const { catalog } = await import('/src/host/catalog.ts')
    const canvas = document.querySelector('canvas')
    // The bench has no host CSS. Decouple the layout from the backing
    // store before applying the half-resolution preview policy.
    canvas.style.cssText = 'width:100vw;height:100vh'
    const renderer = await ThreeRenderer.create(canvas, true)
    const studio = new Studio(canvas, renderer, () => {})
    const gl = canvas.getContext('webgl2')
    const ext = gl.getExtension('WEBGL_lose_context')
    if (!ext) throw Error('WEBGL_lose_context 테스트 확장을 사용할 수 없습니다.')
    const doc = JSON.parse(catalog['00-rime.json'])
    Object.assign(doc.render, { terrainCells: 96, resolution: 0.5, bloom: 0 })
    delete doc.rocks
    if (!(await studio.load('00-rime.json', { override: JSON.stringify(doc) })))
      throw Error(studio.error)
    studio.change((w) => (w.environment.elevation = 31))
    const encode = canvas.toBlob.bind(canvas)
    let attempts = 0
    canvas.toBlob = (resolve, ...args) => {
      attempts++
      encode(
        (blob) => {
          ext.loseContext()
          resolve(blob)
        },
        ...args,
      )
    }
    studio.togglePlayback()
    await studio.capture()
    const first = studio.error
    await studio.capture()
    const second = studio.error
    await new Promise((resolve) => requestAnimationFrame(resolve))
    studio.togglePlayback()
    studio.change((w) => (w.environment.elevation = 45))
    await studio.saveAs()
    const output = {
      raster: [canvas.width, canvas.height],
      attempts,
      first,
      second,
      saved: saved?.environment?.elevation,
      lost: renderer.lost.aborted,
      running: studio.engine.clock.playing,
    }
    await studio.dispose()
    return output
  })
  assert.deepEqual(errors, [])
  assert.deepEqual(downloads, [])
  assert.deepEqual(output.raster, [240, 100])
  assert.equal(output.attempts, 1)
  assert.match(output.first, /그래픽 장치/)
  assert.equal(output.second, output.first)
  assert.equal(output.saved, 31)
  assert.ok(output.lost && !output.running)
  console.log('PASS', output)
})
