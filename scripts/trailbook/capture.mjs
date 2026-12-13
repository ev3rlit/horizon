// Capture real runtime views. Keep lossless PNGs for the controlled
// resolution comparisons. Encode the long contact strip more compactly.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { fingerprint } from '../sequence/store.mjs'
import { browserTest } from '../../tests/browser.mjs'
import { directory, fileName, lossless, hash, json, read, write } from './views.mjs'
import { fps, parseWorld } from 'astra-engine/core'

const plan = await read(join(directory, 'plan.json'))
const { size, regions } = JSON.parse(plan)
const { version } = await json('package.json')
const gl = process.env.GL === '1'
const files = join(directory, 'frames')
await mkdir(files, { recursive: true })
const report = { version, engine: await fingerprint(), plan: hash(plan), size, fps, captures: [] }
await browserTest(async (browser, url) => {
  const errors = []
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1 })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|shader error|GL_INVALID/i.test(m.text()))
      errors.push(m.text().slice(0, 420))
  })
  await page.goto(url + '/tests/bench.html')
  report.browser = browser.version()
  report.device = await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime, evaluate } = await import('/src/engine/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const canvas = document.querySelector('canvas')
    const gpu = await ThreeRenderer.create(canvas, gl)
    gpu.resize(innerWidth, innerHeight)
    const runtime = new Runtime(gpu, generate)
    Object.assign(window, { gpu, runtime, canvas, evaluate })
    return gpu.device
  }, gl)
  if (process.env.NATIVE_GPU === '1') {
    assert.ok(!report.device.software && !report.device.fallback)
    if (!gl) assert.equal(report.device.api, 'WebGPU')
  }
  if (process.env.TEST_SWIFTSHADER_WEBGPU === '1') assert.equal(report.device.api, 'WebGPU')
  console.log(report.device.api, report.device.name)
  for (const { id, source, views } of regions) {
    const text = await read('worlds/' + id + '.json')
    assert.equal(hash(text), source, 'Rebuild the plan for ' + id)
    const w = parseWorld(text)
    await page.evaluate(async (src) => {
      await runtime.load(src)
      await gpu.submitted()
    }, text)
    assert.deepEqual(errors, [])
    for (const { mark, kind, scales } of views)
      for (const scale of scales) {
        const file = fileName(id, mark.id, scale)
        const png = lossless(mark, scales)
        const { bytes, ...stats } = await page.evaluate(
          ({ mark, scale, png, time }) => {
            const frame = evaluate(runtime.world, time, mark)
            frame.render = { ...frame.render, resolution: scale }
            runtime.draw(frame)
            const { calls, triangles } = gpu.stats
            const bytes = canvas.toDataURL(png ? 'image/png' : 'image/jpeg', 0.945).split(',')[1]
            return { width: canvas.width, height: canvas.height, calls, triangles, bytes }
          },
          { mark, scale, png, time: mark.frame / fps },
        )
        assert.deepEqual(errors, [])
        assert.equal(stats.width, size.width * scale)
        assert.equal(stats.height, size.height * scale)
        const data = Buffer.from(bytes, 'base64')
        assert.ok(stats.calls > 0 && stats.triangles > 10000 && data.length > 1700)
        assert.equal(data[0], png ? 137 : 255)
        const name = file + (png ? '.png' : '.jpg')
        await writeFile(join(files, name), data)
        report.captures.push({
          id,
          kind,
          mark: mark.id,
          frame: mark.frame,
          scale,
          bloom: w.render.bloom,
          ...stats,
          name,
          sha256: hash(data),
        })
        console.log(
          report.captures.length,
          name,
          stats.width,
          stats.height,
          stats.calls,
          stats.triangles,
        )
      }
  }
  await page.evaluate(() => runtime.dispose())
  assert.deepEqual(errors, [])
})
for (const c of report.captures) assert.equal(hash(await readFile(join(files, c.name))), c.sha256)
assert.equal(await fingerprint(), report.engine)
await write('results.json', report)
