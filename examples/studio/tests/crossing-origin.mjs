// Paired renders at identical physical coordinates. A test-only Vite
// transform changes the numerical origin after the ordinary cell choice.
// This catches changes hidden in the motion between adjacent movie frames.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cameraAt, fps, originAxis, parseWorld } from 'everlight-engine/core'
import { sha, number } from '../scripts/sequence/store.mjs'
import { browserTest } from './browser.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'

const base = process.env.OUT ?? 'artifacts/crossing'
const out = join(base, 'origins')
const input = process.argv[2] ?? 'docs/references/worlds/crossing.json'
const source = await readFile(input, 'utf8')
const world = parseWorld(source)
const track = JSON.parse(await readFile(join(base, 'trajectory.json'), 'utf8'))
assert.equal(track.world, sha(source))
await mkdir(out, { recursive: true })
const width = 1920,
  height = 800
const report = { world: track.world, width, height, crossings: [] }
let patched = 0
const replacement = {
  name: 'test-selected-cell',
  enforce: 'pre',
  transform(code, file) {
    if (!file.endsWith('/src/three/renderer.ts')) return
    const before = 'cell.set(originAxis(eye.x), originAxis(eye.y), originAxis(eye.z))'
    assert.equal(code.split(before).length, 2)
    patched++
    report.original = sha(code)
    const result = code.replace(
      before,
      before +
        '\nif (window.fixedCell) cell.fromArray(window.fixedCell)\nwindow.actualCell = cell.toArray()',
    )
    report.modified = sha(result)
    return result
  },
}
const errors = []
await browserTest(
  async (browser, url) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|shader error|GL_INVALID/i.test(m.text()))
        errors.push(m.text().slice(0, 300))
    })
    await page.goto(url + '/examples/studio/tests/bench.html')
    report.browser = browser.version()
    report.device = await page.evaluate(
      async ({ gl, source }) => {
        const { ThreeRenderer } = await import('/src/three/renderer.ts')
        const { Runtime, evaluate } = await import('/packages/engine/src/index.ts')
        const { generate } = await import('/src/host/worker.ts')
        const canvas = document.querySelector('canvas')
        const gpu = await ThreeRenderer.create(canvas, gl)
        gpu.resize(innerWidth, innerHeight)
        const runtime = new Runtime(gpu, generate)
        await runtime.load(source)
        Object.assign(window, { canvas, runtime, stateAt: evaluate })
        return gpu.device
      },
      { gl: process.env.GL === '1', source },
    )
    assert.ok(patched >= 1)
    const draw = async (seconds, cell, tag) => {
      const { actual, base64 } = await page.evaluate(
        ({ seconds, cell }) => {
          window.fixedCell = cell
          runtime.draw(stateAt(runtime.world, seconds))
          return { actual: window.actualCell, base64: canvas.toDataURL().split(',')[1] }
        },
        { seconds, cell },
      )
      assert.deepEqual(errors, [])
      assert.deepEqual(actual, cell ?? cameraAt(world.camera, seconds).eye.map(originAxis))
      const png = Buffer.from(base64, 'base64')
      await writeFile(join(out, tag + '.png'), png)
      return png
    }
    for (let j = 1; j < track.origins.length; j++) {
      const { frame, cell } = track.origins[j]
      const previous = track.origins[j - 1].cell
      const changed = cell.flatMap((v, i) => (v === previous[i] ? [] : [i]))
      assert.equal(changed.length, 1)
      const axis = changed[0]
      const limit = (cell[axis] + previous[axis]) / 2
      let lo = (frame - 1) / fps,
        hi = frame / fps
      for (let i = 0; i < 55; i++) {
        const m = (lo + hi) / 2
        if (originAxis(cameraAt(world.camera, m).eye[axis]) === previous[axis]) lo = m
        else hi = m
      }
      const seconds = (lo + hi) / 2
      const pose = cameraAt(world.camera, seconds)
      assert.ok(Math.abs(pose.eye[axis] - limit) < 1e-7)
      const a = await draw((frame - 1) / fps, null, number(frame - 1))
      const b = await draw(frame / fps, null, number(frame))
      const c = await draw(seconds, previous, 'edge-' + j + '-a')
      const d = await draw(seconds, cell, 'edge-' + j + '-b')
      const e = await draw(seconds, previous, 'edge-' + j + '-return')
      const fixed = measureRGB(c, d)
      const reset = measureRGB(c, e)
      const adjacent = measureRGB(a, b)
      report.crossings.push({
        axis: 'XYZ'[axis],
        limit,
        frame,
        seconds,
        pose,
        previous,
        cell,
        adjacent,
        fixed,
        reset,
        original: [sha(a), sha(b)],
        seam: [sha(c), sha(d), sha(e)],
      })
      console.log(
        '#' + frame,
        seconds,
        's. Same pose, changing the origin',
        fixed.mean,
        fixed.p99,
        fixed.max,
        'return',
        reset.mean,
        'ordinary frame delta',
        adjacent.mean,
      )
    }
    await page.evaluate(() => runtime.dispose())
    assert.deepEqual(errors, [])
  },
  [replacement],
)
await writeFile(join(out, 'results.json'), JSON.stringify(report, null, 2) + '\n')
assert.equal(report.crossings.length, 4)
for (const { adjacent, fixed, reset } of report.crossings) {
  assert.deepEqual([adjacent.width, adjacent.height], [width, height])
  assert.ok(adjacent.sigma > 12 && fixed.sigma > 12)
  assert.ok(fixed.mean <= 0.5 && fixed.p99 <= 3, JSON.stringify(fixed))
  assert.ok(reset.mean <= 0.5 && reset.p99 <= 3, JSON.stringify(reset))
}
