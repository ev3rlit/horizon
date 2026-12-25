import { browserTest } from './browser.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { compare } from '../../../tests/pixels.mjs'

// Compare full worlds through the normal render path before adopting a new
// depth policy. Keep the uncorrected oblique mirror as a laboratory control.
const output = process.env.OUT ?? 'artifacts/depth'
const options = {
  width: Number(process.env.WIDTH ?? 960),
  height: Number(process.env.HEIGHT ?? 400),
  gl: process.env.GL === '1',
}
const worlds = (process.env.WORLDS ?? '00-rime,01-boreal,02-solace').split(',')
const indices = (process.env.INDICES ?? '0,240,480').split(',').map(Number)
const modes = ['standard', 'reversed', 'unadjusted']
await mkdir(output, { recursive: true })
const fixture = {
  name: 'reverse-control',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/src/three/renderer.ts')) return
    const anchor = 'if (view === reflector.getVirtualCamera(camera))'
    assert.ok(code.includes(anchor))
    return code.replace(anchor, 'if (!window.omitClip && view === reflector.getVirtualCamera(camera))')
  },
}
await browserTest(
  async (browser, url) => {
    const { width, height } = options
    const page = await browser.newPage({ viewport: { width, height } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
        errors.push(m.text().slice(0, 300))
    })
    const report = { browser: browser.version(), options, worlds, indices, devices: {}, frames: [] }
    const references = new Map()
    for (const mode of modes) {
      await page.goto(url + '/examples/studio/tests/bench.html?mode=' + mode)
      const device = await page.evaluate(
        async ({ mode, gl, width, height }) => {
          const { ThreeRenderer } = await import('/src/three/renderer.ts')
          const { Runtime, compile } = await import('/packages/engine/src/index.ts')
          const { catalog } = await import('/examples/studio/host/catalog.ts')
          window.omitClip = mode === 'unadjusted'
          const canvas = document.querySelector('canvas')
          const renderer = await ThreeRenderer.create(canvas, gl, mode !== 'standard')
          renderer.resize(width, height)
          const runtime = new Runtime(renderer, async (w) => compile(w))
          Object.assign(window, { runtime, renderer, canvas, catalog })
          return renderer.device
        },
        { mode, ...options },
      )
      report.devices[mode] = device
      if (mode === 'standard') assert.equal(device.reversedDepth, false)
      else if (!device.reversedDepth) {
        assert.equal(device.api, 'WebGL 2')
        console.log('EXT_clip_control 미지원 · 표준 깊이로 대체')
        await page.evaluate(() => runtime.dispose())
        break
      }
      for (const id of worlds) {
        const water = await page.evaluate(async (id) => {
          const w = JSON.parse(catalog[id + '.json'])
          if (window.omitClip && !w.water) return false
          await runtime.load(JSON.stringify(w))
          return !!w.water
        }, id)
        if (mode === 'unadjusted' && !water) continue
        for (const frame of indices) {
          const png = Buffer.from(
            await page.evaluate((frame) => {
              runtime.draw(runtime.frameAt(frame))
              return canvas.toDataURL().split(',')[1]
            }, frame),
            'base64',
          )
          const name = id + '-' + frame
          if (mode === 'standard') references.set(name, png)
          const diff =
            mode === 'unadjusted'
              ? compare(references.get(name), png, 255, 255)
              : compare(references.get(name), png)
          await writeFile(output + '/' + name + '-' + mode + '.png', png)
          report.frames.push({ id, frame, mode, diff })
          console.log(mode, name, 'RGB mean', diff.mean.toFixed(3), 'p99', diff.p99, 'max', diff.max)
        }
        await writeFile(output + '/results.json', JSON.stringify(report, null, 2) + '\n')
        assert.deepEqual(errors, [])
      }
      await page.evaluate(() => runtime.dispose())
    }
    assert.deepEqual(errors, [])
  },
  [fixture],
)
