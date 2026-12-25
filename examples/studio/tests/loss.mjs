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
  await page.goto(url + '/examples/studio/tests/bench.html?world=empty')
  const output = await page.evaluate(async () => {
    let saved
    window.everlight = {
      platform: 'test',
      startupWorld: async () => null,
      saveWorld: async (_, json) => {
        saved = JSON.parse(json)
        return true
      },
    }
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Studio } = await import('/examples/studio/app/controller.ts')
    const { catalog } = await import('/examples/studio/host/catalog.ts')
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
    // Keep a genuine timer query pending through device loss. The driver
    // would usually finish too soon on this tiny scene. Never return an
    // invented duration, only postpone the availability flag.
    let timer,
      polls = 0
    if (renderer.timer.supported) {
      const read = gl.getQueryParameter.bind(gl)
      gl.getQueryParameter = (query, parameter) => {
        if (parameter === gl.QUERY_RESULT_AVAILABLE) {
          polls++
          return false
        }
        return read(query, parameter)
      }
      timer = renderer.timer.sample(() => studio.engine.draw())
    }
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
    const discarded = timer
      ? await Promise.race([timer, new Promise((resolve) => setTimeout(() => resolve('timeout'), 1500))])
      : null
    const stopAt = polls
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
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
      timing: {
        supported: renderer.timer.supported,
        discarded,
        started: polls > 0,
        stopped: stopAt === polls,
      },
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
  if (output.timing.supported) {
    assert.ok(output.timing.started)
    assert.equal(output.timing.discarded, null)
    assert.ok(output.timing.stopped)
  }
  console.log('PASS', output)
})
