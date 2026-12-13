// Compare the entire 7x7 field with the packed visible prefix. The
// reference disables only rejection at the block and plant levels. Neither path changes
// the root order, camera, wind, shape, uniforms, light or shader.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { browserTest } from './browser.mjs'
import { compare } from './pixels.mjs'
import assert from 'node:assert/strict'
const sha = (v) => createHash('sha256').update(v).digest('hex')
const out = process.env.OUT ?? 'artifacts/range-cover'
await mkdir(out, { recursive: true })
const options = {
  width: +(process.env.WIDTH ?? 960),
  height: +(process.env.HEIGHT ?? 400),
  gl: process.env.GL === '1',
}
const report = { options, comparisons: [] }
const reference = {
  name: 'astra-full-ground-cover',
  enforce: 'pre',
  transform(src, id) {
    if (!id.endsWith('/src/three/cover.ts')) return
    report.original = sha(src)
    for (const test of [
      'a * a + b * b + c * c > bounds[j + 3]',
      '!mirror && !frustum.intersectsSphere(ball)',
      'dx * dx + dy * dy + dz * dz > limit',
      '!frustum.intersectsSphere(ball)',
    ]) {
      const match = 'if (' + test + ') continue'
      assert.equal(src.split(match).length, 2)
      src = src.replace(match, 'if (!window.allCover && (' + test + ')) continue')
    }
    report.probe = sha(src)
    return src
  },
}
await browserTest(
  async (browser, url) => {
    const page = await browser.newPage({ viewport: { width: options.width, height: options.height } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
        errors.push(m.text().slice(0, 360))
    })
    await page.goto(url + '/tests/bench.html')
    report.browser = browser.version()
    report.device = await page.evaluate(async ({ width, height, gl }) => {
      const { ThreeRenderer } = await import('/src/three/renderer.ts')
      const { Runtime, evaluate } = await import('/src/engine/index.ts')
      const { generate } = await import('/src/host/worker.ts')
      const canvas = document.querySelector('canvas')
      const gpu = await ThreeRenderer.create(canvas, gl)
      gpu.resize(width, height)
      const runtime = new Runtime(gpu, generate)
      Object.assign(window, { gpu, runtime, canvas, evaluate })
      return gpu.device
    }, options)
    assert.ok(report.probe)
    console.log(report.device.api, report.device.name)
    if (process.env.TEST_SWIFTSHADER_WEBGPU === '1') assert.equal(report.device.api, 'WebGPU')
    if (process.env.NATIVE_GPU === '1') assert.ok(!report.device.software && !report.device.fallback)
    for (const scene of ['06-skye', '07-wadi-rum']) {
      const text = await readFile('worlds/' + scene + '.json', 'utf8')
      const w = JSON.parse(text)
      w.render.resolution = 1
      await page.evaluate(async (src) => {
        await runtime.load(src)
        await gpu.submitted()
      }, JSON.stringify(w))
      const views = [
        ['frame', 0],
        ['frame', 1],
        ['frame', 408],
        ['reverse', 408],
        ['frame', 816],
        ['bookmark', 3],
        ['bookmark', 11],
        ['frame', 0],
      ]
      for (const [view, at] of views) {
        const data = await page.evaluate(
          ([view, at]) => {
            const frame =
              view === 'bookmark'
                ? evaluate(
                    runtime.world,
                    runtime.world.bookmarks[at].frame / 24,
                    runtime.world.bookmarks[at],
                  )
                : runtime.frameAt(at)
            if (view === 'reverse') {
              const { target, eye } = frame.pose
              frame.pose = {
                ...frame.pose,
                target: [2 * eye[0] - target[0], target[1], 2 * eye[2] - target[2]],
              }
            }
            // The first draw may rebuild the rock depth layer after a
            // teleport. Settle both light-space grids before either tally.
            window.allCover = true
            runtime.draw(frame)
            return [true, false].map((all) => {
              window.allCover = all
              runtime.draw(frame)
              const { calls, triangles } = gpu.stats
              return { calls, triangles, image: canvas.toDataURL('image/png').split(',')[1] }
            })
          },
          [view, at],
        )
        const [full, cut] = data
        const images = data.map((r) => Buffer.from(r.image, 'base64'))
        for (const r of data) delete r.image
        assert.ok(cut.triangles <= full.triangles)
        assert.ok(full.calls === cut.calls || full.calls === cut.calls + 1)
        assert.equal((full.triangles - cut.triangles) % (scene === '06-skye' ? 30 : 59), 0)
        const difference = compare(images[0], images[1], 0.01, 0)
        report.comparisons.push({
          scene,
          source: sha(text),
          view,
          at,
          full,
          cut,
          difference,
          hashes: images.map(sha),
        })
        console.log(scene, view, at, full.triangles, '->', cut.triangles, difference.max)
        assert.deepEqual(errors, [])
      }
    }
    assert.ok(report.comparisons.some((r) => r.full.triangles - r.cut.triangles > 100000))
    for (const scene of new Set(report.comparisons.map((row) => row.scene))) {
      const sequence = report.comparisons.filter((row) => row.scene === scene)
      assert.deepEqual(sequence.at(-1).full, sequence[0].full)
      assert.deepEqual(sequence.at(-1).cut, sequence[0].cut)
      assert.deepEqual(sequence.at(-1).hashes, sequence[0].hashes)
    }
    await page.evaluate(() => runtime.dispose())
    assert.deepEqual(errors, [])
  },
  [reference],
)
await writeFile(out + '/results.json', JSON.stringify(report, null, 2) + '\n')
