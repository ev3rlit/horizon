// Freeze the clock and truck the lens sideways. Subtract motion seen in
// a 3x-per-axis reference before measuring a frame-to-frame residual.
// The fixture substitutes the previous filter (0be053e) or bypasses
// ripple filtering. The high resolution reference always uses production.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { browserTest } from './browser.mjs'
import { fingerprint } from '../scripts/sequence/store.mjs'

const gl = process.env.GL === '1'
const out = process.env.OUT ?? 'artifacts/sand-stability-' + (gl ? 'webgl2' : 'webgpu')
const options = { width: 720, height: 300, factor: 3, stepM: 0.01, positions: 17, gl }
const report = { engine: await fingerprint(), options, shots: [] }
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const fixture = {
  name: 'astra-test-sand-footprint',
  enforce: 'pre',
  transform(source, id) {
    if (!id.endsWith('/src/three/sand-surface.ts')) return
    report.original = hash(source)
    const replace = (part, replacement) => {
      assert.equal(source.split(part).length, 2, part)
      source = source.replace(part, replacement)
    }
    replace(
      'const grainBias = float(-0.75)',
      'const grainBias = uniform(-0.75), previous = uniform(0), bypass = uniform(0)',
    )
    replace(
      'k.value =',
      'previous.value = Number(window.filterTest === "previous"); grainBias.value = previous.value ? 0 : -0.75; bypass.value = Number(window.filterTest === "unfiltered"); k.value =',
    )
    for (const [key, low, high] of [
      ['pass', 0.65, 2.85],
      ['harmonic', 0.28, 1.4],
    ]) {
      const start = 'const ' + key + ' = '
      const rhs = source.split(start)[1].split('\n')[0]
      const original =
        'smoothstep(' +
        low +
        ',' +
        high +
        ',fwidth(carrier).mul(1.07).add(fwidth(t).mul(2.8))).oneMinus()'
      replace(start + rhs, start + 'mix(' + rhs + ',' + original + ',previous).max(bypass)')
    }
    report.fixture = hash(source)
    return source
  },
}
await mkdir(out, { recursive: true })
await browserTest(
  async (browser, url) => {
    const page = await browser.newPage({ viewport: { width: options.width, height: options.height } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (
        m.type() === 'error' ||
        /GPUValidationError|GL_INVALID|shader error|INVALID_OPERATION/i.test(m.text())
      )
        errors.push(m.text().slice(0, 400))
    })
    await page.goto(url + '/tests/bench.html')
    report.chromium = browser.version()
    report.device = await page.evaluate(async ({ gl }) => {
      const { ThreeRenderer } = await import('/src/three/renderer.ts')
      const { Runtime } = await import('/src/engine/index.ts')
      const { generate } = await import('/src/host/worker.ts')
      const { catalog } = await import('/src/host/catalog.ts')
      const canvas = document.querySelector('canvas')
      const renderer = await ThreeRenderer.create(canvas, gl)
      const runtime = new Runtime(renderer, generate)
      Object.assign(window, { renderer, runtime, canvas, catalog })
      const { api, name, software, fallback, samples, reversedDepth } = renderer.device
      return { api, name, software, fallback, samples, reversedDepth }
    }, options)
    assert.equal(report.device.api, gl ? 'WebGL 2' : 'WebGPU')
    if (process.env.NATIVE_GPU === '1') assert.ok(!report.device.software && !report.device.fallback)
    for (const [id, mark] of [
      ['08-namib', 'grains'],
      ['08-namib', 'divide'],
      ['07-wadi-rum', 'ripple'],
      ['08-namib', 'ripples'],
      ['07-wadi-rum', 'sandbank'],
      ['04-stokksnes', 'tide'],
    ]) {
      const row = await page.evaluate(
        async ({ id, mark, width, height, factor, stepM, positions }) => {
          const w = JSON.parse(catalog[id + '.json'])
          const m = w.bookmarks.find((b) => b.id === mark)
          const modes = w.terrain.elevation.dunes.transport
            ? ['previous', 'filtered', 'unfiltered']
            : ['coast']
          w.render.resolution = 1
          w.environment.wind = 0
          renderer.resize(width, height)
          await runtime.load(JSON.stringify(w), { bookmark: mark })
          const dx = m.target[0] - m.eye[0],
            dz = m.target[2] - m.eye[2]
          const length = Math.hypot(dx, dz)
          const frame = runtime.frameAt(m.frame)
          const x0 = width / 8,
            y0 = height / 2,
            nx = (width * 3) / 4,
            ny = height * 0.45
          const scratch = [1, factor].map((s) =>
            new OffscreenCanvas(s * width, s * height).getContext('2d', { willReadFrequently: true }),
          )
          const count = nx * ny
          const image = (scale, mode = 'filtered') => {
            window.filterTest = mode
            renderer.resize(width * scale, height * scale)
            runtime.draw(frame)
            const ctx = scratch[Number(scale !== 1)]
            if (canvas.width !== ctx.canvas.width || canvas.height !== ctx.canvas.height)
              throw Error('Unexpected raster')
            ctx.drawImage(canvas, 0, 0)
            const pixels = ctx.getImageData(x0 * scale, y0 * scale, nx * scale, ny * scale).data
            const luma = new Float32Array(count)
            for (let y = 0; y < ny * scale; y++)
              for (let x = 0; x < nx * scale; x++) {
                const i = 4 * (x + y * nx * scale)
                luma[Math.floor(y / scale) * nx + Math.floor(x / scale)] +=
                  (0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]) /
                  (scale * scale)
              }
            return luma
          }
          const trace = Object.fromEntries(
            modes.map((mode) => [mode, { rms: [], temporal: [], largeSteps: 0 }]),
          )
          const previous = {}
          let clearance = Infinity,
            contrast = 0
          for (let i = 0; i < positions; i++) {
            const t = ((i - (positions - 1) / 2) * stepM) / length
            const move = ([x, y, z]) => [x - dz * t, y, z + dx * t]
            frame.pose = { eye: move(m.eye), target: move(m.target), fov: m.fov }
            const [x, y, z] = frame.pose.eye
            clearance = Math.min(clearance, y - runtime.terrain.floor(x, z))
            const gold = image(factor)
            const avg = gold.reduce((a, b) => a + b, 0) / count
            contrast += Math.sqrt(gold.reduce((a, b) => a + (b - avg) ** 2, 0) / count) / positions
            for (const mode of modes) {
              const result = trace[mode]
              const diff = image(1, mode)
              const last = previous[mode]
              let squared = 0,
                temporal = 0
              for (let k = 0; k < count; k++) {
                const e = (diff[k] -= gold[k])
                squared += e * e
                if (last) {
                  const step = e - last[k]
                  temporal += step * step
                  if (Math.abs(step) > 16) result.largeSteps++
                }
              }
              previous[mode] = diff
              result.rms.push(Math.sqrt(squared / count))
              if (last) result.temporal.push(Math.sqrt(temporal / count))
            }
          }
          for (const value of Object.values(trace)) {
            const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length
            value.meanRms = avg(value.rms)
            value.meanTemporal = avg(value.temporal)
            value.largeFraction = value.largeSteps / (count * (positions - 1))
          }
          return { id, mark, frame: m.frame, region: [x0, y0, nx, ny], clearance, contrast, trace }
        },
        { ...options, id, mark },
      )
      assert.deepEqual(errors, [])
      assert.ok(
        row.clearance > 0 && row.contrast > 2,
        JSON.stringify([id, mark, row.clearance, row.contrast]),
      )
      for (const [mode, v] of Object.entries(row.trace)) {
        assert.ok(v.meanTemporal > 0 && v.meanRms > 0)
        console.log(
          id,
          mark,
          mode,
          v.meanRms.toFixed(3),
          v.meanTemporal.toFixed(3),
          v.largeFraction.toFixed(5),
        )
      }
      // Keep a small driver tolerance for close rock / sand mixtures.
      // Demand a measurable improvement on all three dune views, and
      // check that filtering actually removes alias at the far divide.
      const { filtered, previous, unfiltered } = row.trace
      if (filtered) {
        const limit = id === '08-namib' ? 0.9 : 1.03
        assert.ok(filtered.meanRms <= previous.meanRms * limit, mark + ' spatial residual')
        assert.ok(filtered.meanTemporal <= previous.meanTemporal * limit, mark + ' motion residual')
        if (mark === 'divide' || mark === 'sandbank')
          assert.ok(filtered.meanTemporal < 0.95 * unfiltered.meanTemporal, mark + ' ripple filter')
      }
      report.shots.push(row)
    }
    await page.evaluate(() => runtime.dispose())
    assert.deepEqual(errors, [])
    assert.ok(report.fixture && report.fixture !== report.original)
    await writeFile(
      join(out, 'results.json'),
      JSON.stringify(report, (_, v) => (typeof v === 'number' ? +v.toFixed(7) : v), 2) + '\n',
    )
  },
  [fixture],
)
