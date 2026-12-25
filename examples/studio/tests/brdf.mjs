import { browserTest } from './browser.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { measureRGB } from '../../../tests/pixels.mjs'

const width = 1024
const rows = []
for (const metallic of [1, 0])
  for (const nv of [1, 0.5, 0.1, metallic ? 0.03 : 0])
    for (const roughness of [0, 0.25, 0.6, 1]) rows.push({ metallic, nv, roughness })

// Independent double precision oracle. Importance-sample GGX half vectors
// to integrate even very narrow lobes. Use Smith's original tangent form.
const directions = [],
  inputs = [],
  expected = [],
  weights = []
for (const { metallic, nv, roughness } of rows) {
  const vx = Math.sqrt(1 - nv ** 2),
    alpha2 = Math.max(0.09, roughness) ** 4
  const base = metallic ? 1 : 0.38
  const f0 = metallic ? 1 : 0.04
  const diffuse = metallic ? 0 : base
  const smith = (cos) => Math.sqrt(1 + (alpha2 * (1 - cos ** 2)) / cos ** 2)
  for (let i = 0; i < width; i++) {
    const t = (i + 0.5) / width,
      phi = i * Math.PI * (3 - Math.sqrt(5))
    const h = Math.atan(Math.sqrt((alpha2 * t) / (1 - t)))
    const hx = Math.sin(h) * Math.cos(phi),
      hy = Math.sin(h) * Math.sin(phi),
      nh = Math.cos(h)
    const vh = vx * hx + nv * nh,
      nl = 2 * vh * nh - nv
    directions.push(2 * vh * hx - vx, 2 * vh * hy, nl, base)
    inputs.push(nv, roughness, metallic, 0.04)
    const d = alpha2 / (Math.PI * (1 + (alpha2 - 1) * nh ** 2) ** 2)
    const f = f0 + (1 - f0) * (1 - vh) ** 5
    let value = 0
    if (nl > 0 && nv > 0) {
      const g = 2 / (smith(nv) + smith(nl))
      value = nl * ((diffuse * (1 - f)) / Math.PI + (d * g * f) / (4 * nl * nv))
    }
    expected.push(value, alpha2, f0, diffuse)
    weights.push((4 * Math.max(0, vh)) / (d * nh * width))
  }
}
const decode = (s) => {
  const buffer = Buffer.from(s, 'base64')
  return new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4)
}
function inspect({ values, sequence }) {
  const data = decode(values)
  assert.equal(data.length, expected.length)
  const errors = []
  const energy = rows.map((row, y) => {
    let integral = 0
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      for (let c = 0; c < 4; c++) {
        const index = i * 4 + c,
          reference = expected[index]
        assert.ok(Number.isFinite(data[index]) && data[index] >= 0)
        errors.push(Math.abs(data[index] - reference) / Math.max(0.01, reference))
      }
      integral += weights[i] * data[4 * i]
    }
    return { ...row, integral }
  })
  errors.sort((a, b) => a - b)
  const series = decode(sequence)
  assert.equal(series.length, width * 16 * 4)
  function motion(c) {
    let variance = 0,
      mean = 0
    for (let x = 0; x < width; x++) {
      let sum = 0,
        squared = 0
      for (let y = 0; y < 16; y++) {
        const value = series[(y * width + x) * 4 + c]
        sum += value
        squared += value * value
      }
      variance += squared / 16 - (sum / 16) ** 2
      mean += sum / 16
    }
    return { rms: Math.sqrt(variance / width), mean: mean / width }
  }
  return {
    energy,
    p99: errors[Math.floor(errors.length * 0.99)],
    max: errors.at(-1),
    raw: motion(0),
    filtered: motion(1),
  }
}
await browserTest(async (browser, url) => {
  for (const gl of [false, true]) {
    const page = await browser.newPage()
    const out = (process.env.OUT ?? 'artifacts/brdf') + (gl ? '/webgl' : '/webgpu')
    await mkdir(out, { recursive: true })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
        errors.push(m.text().slice(0, 1200))
    })
    await page.goto(url + '/examples/studio/tests/bench.html')
    const frame = await page.evaluate(
      async (args) => {
        const { probeBRDF } = await import('/examples/studio/tests/brdf-probe.mjs')
        return probeBRDF(...args)
      },
      [gl, width, rows.length, directions, inputs],
    )
    assert.deepEqual(errors, [])
    if (process.env.NATIVE_GPU === '1') assert.equal(frame.webgpu, !gl)
    const chart = Buffer.from(frame.chart, 'base64')
    await writeFile(out + '/spheres.png', chart)
    const report = inspect(frame)
    report.chart = measureRGB(chart, chart)
    await writeFile(out + '/report.json', JSON.stringify(report, null, 2))
    const { energy, raw, filtered, p99, max } = report
    console.log(frame.webgpu ? 'WebGPU' : 'WebGL 2', { p99, max, raw, filtered })
    assert.ok(report.chart.sigma > 15)
    assert.ok(p99 < 0.005 && max < 0.03)
    for (const row of energy.filter((row) => row.metallic))
      assert.ok(row.integral > 0 && row.integral <= 1.02, JSON.stringify(row))
    assert.ok(Math.abs(energy[3].integral - (1 - Math.log(2))) < 0.003)
    assert.ok(filtered.mean > raw.mean * 0.8 && filtered.mean < raw.mean * 1.2)
    assert.ok(filtered.rms / filtered.mean < (0.9 * raw.rms) / raw.mean)
    await page.close()
  }
})
