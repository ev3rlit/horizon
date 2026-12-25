// The water can be drawn before or after the sky. Neither draw order nor
// adding a second camera may change the clouds in the sky of the first camera.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { PNG } from 'pngjs'
import { browserTest } from './browser.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'

const out = process.env.OUT ?? 'artifacts/sky-views'
await mkdir(out, { recursive: true })
const width = 960,
  height = 400
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
function crop(bytes, y, rows) {
  const p = PNG.sync.read(bytes)
  assert.deepEqual([p.width, p.height], [width, height])
  return PNG.sync.write({
    width,
    height: rows,
    data: p.data.subarray(4 * width * y, 4 * width * (y + rows)),
  })
}
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width, height } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (
      m.type() === 'error' ||
      /GPUValidationError|shader error|GL_INVALID|INVALID_OPERATION/i.test(m.text())
    )
      errors.push(m.text().slice(0, 280))
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  const device = await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/packages/engine/src/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const { catalog } = await import('/examples/studio/host/catalog.ts')
    const canvas = document.querySelector('canvas')
    const renderer = await ThreeRenderer.create(canvas, gl)
    renderer.resize(innerWidth, innerHeight)
    const engine = new Runtime(renderer, generate)
    Object.assign(window, { renderer, engine, canvas, catalog })
    return renderer.device
  }, process.env.GL === '1')
  const frames = [0, 300]
  const entries = [],
    checks = [],
    shots = new Map()
  for (const id of ['shore', 'opaque', 'no-mirror', 'clear']) {
    const world = await page.evaluate(async (id) => {
      const doc = JSON.parse(catalog['04-stokksnes.json'])
      if (!(doc.water.shoreDepth > 0)) throw Error('해안 시험에는 얕은 물 재질이 필요합니다.')
      // Avoid distant changes in bloom from affecting the top of the sky.
      doc.render.bloom = 0
      if (id === 'opaque') delete doc.water.shoreDepth
      if (id === 'no-mirror') doc.render.passes = { ...doc.render.passes, reflections: false }
      if (id === 'clear') doc.environment.clouds = 0
      const text = JSON.stringify(doc)
      if (!(await engine.load(text))) throw Error('해안 로드 실패')
      return text
    }, id)
    for (const frame of frames) {
      const { uri, targets, textures, calls } = await page.evaluate((frame) => {
        engine.seekFrame(frame)
        engine.draw()
        return {
          uri: canvas.toDataURL().split(',')[1],
          targets: renderer.memory.renderTargets,
          textures: renderer.memory.textures,
          calls: renderer.stats.calls,
        }
      }, frame)
      const bytes = Buffer.from(uri, 'base64')
      assert.deepEqual(errors, [])
      const key = id + '-' + frame
      await writeFile(join(out, key + '.png'), bytes)
      entries.push({ id, frame, world: hash(world), sha256: hash(bytes), targets, textures, calls })
      shots.set(key, bytes)
    }
  }
  await page.evaluate(() => engine.dispose())
  assert.deepEqual(errors, [])
  for (const frame of frames) {
    const diff = (a, b, y, rows) =>
      measureRGB(...[a, b].map((id) => crop(shots.get(id + '-' + frame), y, rows)))
    const sky = (a, b) => diff(a, b, 0, 64)
    const value = {
      frame,
      reflection: sky('shore', 'no-mirror'),
      order: sky('shore', 'opaque'),
      control: sky('no-mirror', 'opaque'),
      clouds: sky('no-mirror', 'clear'),
      surface: diff('shore', 'no-mirror', 200, 200),
    }
    checks.push(value)
    console.log(
      device.api,
      frame,
      ...Object.entries(value)
        .slice(1)
        .map(([k, v]) => k + ' ' + v.mean.toFixed(4)),
    )
  }
  await writeFile(
    join(out, 'results.json'),
    JSON.stringify({ device, browser: browser.version(), width, height, entries, checks }, null, 2) +
      '\n',
  )
  for (const r of checks) {
    assert.ok(r.clouds.mean > 2, '구름 차이를 확인할 수 없는 구도입니다.')
    assert.ok(r.surface.mean > 1, '반사 유무가 수면에 드러나지 않습니다.')
    for (const label of ['control', 'order', 'reflection']) {
      const d = r[label]
      assert.ok(d.mean <= 0.5 && d.p99 <= 3, JSON.stringify({ frame: r.frame, label, ...d }))
    }
  }
})
