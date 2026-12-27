// Compare built galleries in the same browser, with the camera held at the foot of the stairs.
// DEMO_BASE points at the new gallery. Optionally provide GEOMETRY_BASE for the reference build.
// VG_COMPARE=1 also measures GPU selection without compute rasterization. VG_REVERSE=1 flips order.
import { chromium } from 'playwright'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const [api = 'webgpu', height = '720'] = process.argv.slice(2)
const gallery = process.env.DEMO_BASE || 'http://127.0.0.1:5198/rendering/demos/'
const out = process.env.DEMO_OUT || 'artifacts/demo-qa/geometry/' + api
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({
  ...(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' }),
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
})
const save = (file, value) => writeFileSync(join(out, file + '.json'), JSON.stringify(value))
async function run(base, label, exercise, path) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  const errors = [],
    files = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (e) => {
    if (e.type() === 'error' || /GPUValidationError|INVALID_OPERATION/.test(e.text()))
      errors.push(e.text().slice(0, 300))
  })
  page.on('request', (r) => {
    const name = new URL(r.url()).pathname.split('/').pop()
    if (name.endsWith('.bin')) files.push(name)
  })
  page.setDefaultTimeout(60000)
  const frame = () => page.evaluate(() => +document.body.dataset.frames)
  const wait = async (n) => {
    await page.waitForFunction(
      (n) => document.body.dataset.error || +document.body.dataset.frames >= n,
      n,
    )
    const error = await page.locator('body').getAttribute('data-error')
    if (error) throw Error(error)
  }
  const info = () => page.evaluate(() => JSON.parse(document.querySelector('#info').textContent))
  const log = { api, height, label, chrome: browser.version(), errors, files }
  try {
    await page.goto(
      base + '?api=' + api + '&d=1&h=' + height + '&profile=1' + (path ? '&vg=' + path : ''),
    )
    await wait(5)
    await page.keyboard.down('s')
    await wait(50)
    await page.keyboard.up('s')
    await wait((await frame()) + 20)
    log.start = await info()
    assert.deepEqual(log.start.eye, [-0.47, 1.48, 9.3])
    log.device = await page.evaluate(async (api) => {
      if (api === 'webgpu') {
        const adapter = await navigator.gpu.requestAdapter()
        return {
          vendor: adapter.info.vendor,
          architecture: adapter.info.architecture,
          fallback: adapter.info.isFallbackAdapter,
        }
      }
      const gl = document.querySelector('canvas').getContext('webgl2')
      return {
        renderer: gl.getParameter(
          gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER,
        ),
      }
    }, api)
    // Starting a fresh observation window excludes scene construction and network warm-up.
    const reset = async () => {
      await page.keyboard.press('g')
      await page.keyboard.press('g')
    }
    const capture = async (suffix) => {
      const download = page.waitForEvent('download')
      await page.locator('#profile-save').click()
      const data = JSON.parse(readFileSync(await (await download).path(), 'utf8'))
      save(label + suffix, data)
      return data
    }
    await reset()
    await page.waitForFunction(() => +document.querySelector('#profiler').dataset.samples >= 90)
    const data = await capture('-profile')
    log.samples = data.samples.length
    log.summary = data.summary
    log.end = await info()
    log.openingFiles = [...new Set(files)]
    log.payloads = await page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .filter((e) => /\.bin(?:\?|$)/.test(e.name))
        .map((e) => ({ name: new URL(e.name).pathname.split('/').pop(), bytes: e.encodedBodySize })),
    )
    console.log(
      label,
      api,
      JSON.stringify(log.summary),
      log.end.geometry?.selectedTriangles,
      log.openingFiles.length,
    )
    assert.deepEqual(log.end.eye, log.start.eye)
    if (label !== 'before') {
      const g = log.end.geometry
      assert.equal(g.path, api === 'webgl2' ? 'cpu' : path || 'hybrid')
      if (g.path !== 'cpu') {
        assert.ok(g.feedbackFrame >= 0 && g.visited > 0 && g.feedbackFrame < log.end.frame)
        assert.ok(g.feedbackFrame > log.start.geometry.feedbackFrame)
        assert.equal(log.device.fallback, false)
        if (g.path === 'hybrid') {
          assert.ok(g.rasterTriangles > 0 && g.rasterPixels > 0)
          assert.ok(g.rasterTriangles < g.selectedTriangles)
        } else assert.equal(g.rasterTriangles, 0)
      }
    }
    await page.screenshot({ path: join(out, label + '.jpg'), quality: 93 })
    if (process.env.VG_COMPARE === '1') {
      // Same physical segment, not the same number of frames. Let each path run at its own pace.
      await reset()
      await page.keyboard.down('w')
      await page.waitForFunction(
        () => JSON.parse(document.querySelector('#info').textContent).eye[2] <= 4.5,
      )
      await page.keyboard.up('w')
      const end = await info()
      const walking = await capture('-walk')
      log.walk = { end, summary: walking.summary, samples: walking.samples.length }
      assert.ok(end.eye[2] < log.start.eye[2] && walking.samples.length > 0)
      assert.notEqual(log.end.geometry.selectedTriangles, end.geometry.selectedTriangles)
      console.log(label, 'walk', walking.samples.length, walking.summary.fps, end.eye[2])
      if (exercise) {
        await page.keyboard.down('s')
        await page.waitForFunction(
          () => JSON.parse(document.querySelector('#info').textContent).eye[2] === 9.3,
        )
        await page.keyboard.up('s')
      }
    }
    if (exercise) {
      const g = log.end.geometry
      assert.ok(g.selectedTriangles < g.sourceTriangles && g.resident > 8 && g.resident < g.total)
      assert.ok(log.openingFiles.length >= g.resident && log.openingFiles.length < g.total)
      assert.ok(files.every((name) => name.includes('_mesh_')))
      assert.equal(g.requests, log.start.geometry.requests)
      assert.ok(data.samples.every((s) => s.geometry.residentBytes <= s.geometry.budgetBytes))
      const action = async (index) => {
        const prior = await frame()
        await page
          .locator('#controls button')
          .nth(index)
          .evaluate((b) => b.click())
        await wait(prior + 36)
        const value = (await info()).geometry
        assert.ok(value.residentBytes <= value.budgetBytes)
        return value
      }
      log.full = await action(0)
      assert.equal(log.full.resident, g.total)
      assert.equal(log.full.sourceTriangles, log.full.selectedTriangles)
      log.clear = await action(1)
      assert.equal(log.clear.resident, 8)
      log.restore = await action(1)
      // Resetting to roots discards the walk-in LOD hysteresis. Compare recovery with
      // this cold selection, not the active cut inherited from the automatic approach.
      assert.ok(log.restore.resident > log.clear.resident && log.restore.resident < g.total)
      assert.ok(log.restore.selectedTriangles > log.clear.selectedTriangles)
      log.missing = await action(2)
      assert.ok(log.missing.failed > 0 && log.missing.fallbacks > 0)
      log.recovered = await action(2)
      assert.ok(log.missing.selectedTriangles < log.restore.selectedTriangles)
      assert.equal(log.recovered.selectedTriangles, log.restore.selectedTriangles)
      await page.keyboard.down('w')
      await wait((await frame()) + 40)
      await page.keyboard.up('w')
      log.moved = await info()
      assert.ok(log.moved.eye[2] < log.end.eye[2])
      assert.notEqual(log.moved.geometry.selectedTriangles, g.selectedTriangles)
    }
    assert.deepEqual(errors, [])
  } finally {
    save(label, log)
    await page.close()
  }
}
try {
  const trials = []
  if (process.env.GEOMETRY_BASE) trials.push([process.env.GEOMETRY_BASE, 'before', false])
  if (process.env.VG_COMPARE === '1' && api === 'webgpu') trials.push([gallery, 'gpu', false, 'gpu'])
  trials.push([gallery, 'after', process.env.VG_EXERCISE !== '0', process.env.VIRTUAL_PATH])
  if (process.env.VG_REVERSE === '1') trials.reverse()
  for (const trial of trials) await run(...trial)
} finally {
  await browser.close()
}
