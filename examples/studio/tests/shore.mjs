// Vary only the optical transition at the waterline. Compare the same
// 300x96 pixels at the fixed gate, and also keep the whole frame for review.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { browserTest } from './browser.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'

const out = process.env.OUT ?? 'artifacts/shore'
await mkdir(out, { recursive: true })
const source = await readFile('examples/studio/worlds/04-stokksnes.json', 'utf8')
const world = JSON.parse(source)
const width = 2592,
  height = 1080
const crop = { x: 1856, y: 942, width: 300, height: 96 }
const hash = (b) => createHash('sha256').update(b).digest('hex')
const summary = (values) => {
  const sorted = values.sort((a, b) => a - b)
  const percentile = (p) => sorted[Math.ceil(p * sorted.length) - 1]
  return {
    count: sorted.length,
    p05: percentile(0.05),
    p50: percentile(0.5),
    p95: percentile(0.95),
    p99: percentile(0.99),
    p999: percentile(0.999),
    max: percentile(1),
  }
}
function inspect(bytes) {
  const png = PNG.sync.read(bytes)
  assert.equal(png.width, width)
  assert.equal(png.height, height)
  const at = (x, y) => {
    const i = 4 * ((crop.y + y) * width + crop.x + x)
    return 0.2126 * png.data[i] + 0.7152 * png.data[i + 1] + 0.0722 * png.data[i + 2]
  }
  const luminance = [],
    gradients = []
  for (let y = 0; y < crop.height; y++)
    for (let x = 0; x < crop.width; x++) {
      const value = at(x, y)
      luminance.push(value)
      if (x + 1 < crop.width) gradients.push(Math.abs(value - at(x + 1, y)))
      if (y + 1 < crop.height) gradients.push(Math.abs(value - at(x, y + 1)))
    }
  return {
    luma: summary(luminance),
    difference: summary(gradients),
    over8: gradients.filter((d) => d > 8).length,
  }
}
const errors = []
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|shader error|GL_INVALID/i.test(m.text()))
      errors.push(m.text().slice(0, 300))
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  const device = await page.evaluate(
    async ({ source, webgl }) => {
      const { ThreeRenderer } = await import('/src/three/renderer.ts')
      const { Runtime } = await import('/packages/engine/src/index.ts')
      const { generate } = await import('/src/host/worker.ts')
      const canvas = document.querySelector('canvas')
      const renderer = await ThreeRenderer.create(canvas, webgl)
      renderer.resize(innerWidth, innerHeight)
      const engine = new Runtime(renderer, generate)
      if (!(await engine.load(source))) throw Error('월드 열기 실패')
      engine.seekFrame(0)
      Object.assign(window, { engine, renderer, canvas })
      return renderer.device
    },
    { source, webgl: process.env.GL === '1' },
  )
  const depth = world.water.shoreDepth
  assert.ok(depth > 0)
  const tested = [...new Set([0, 0.03, 0.05, 0.06, 0.07, 0.08, 0.12, depth])].sort((a, b) => a - b)
  const entries = []
  let baseline, original
  for (const [index, value] of [...tested, depth].entries()) {
    const result = await page.evaluate((value) => {
      const doc = structuredClone(engine.world)
      doc.water.shoreDepth = value
      if (!engine.update(JSON.stringify(doc))) throw Error('수심 변경 중 재생성 요청')
      engine.draw()
      const { calls, triangles } = renderer.stats
      return { png: canvas.toDataURL().split(',')[1], calls, triangles, t: engine.clock.time }
    }, value)
    assert.deepEqual(errors, [])
    const { png, ...stats } = result
    assert.equal(stats.t, 0)
    if (index) assert.deepEqual(stats, entries[0].stats)
    const bytes = Buffer.from(png, 'base64')
    if (!baseline) baseline = bytes
    const name = index === tested.length ? 'restored' : 'depth-' + Math.round(value * 1000) + 'mm'
    const entry = {
      name,
      depth: value,
      stats,
      sha256: hash(bytes),
      ...inspect(bytes),
      delta: measureRGB(baseline, bytes),
    }
    if (value === depth) {
      if (original) entry.repeated = compare(original, bytes)
      else original = bytes
    }
    if (value > 0) assert.ok(entry.delta.max > 0)
    await writeFile(join(out, name + '.png'), bytes)
    console.log(
      name,
      'p95',
      entry.luma.p95.toFixed(2),
      '|Δ| p99',
      entry.difference.p99.toFixed(2),
      '|Δ| > 8',
      entry.over8,
    )
    entries.push(entry)
  }
  await page.evaluate(() => engine.dispose())
  assert.deepEqual(errors, [])
  await writeFile(
    join(out, 'results.json'),
    JSON.stringify(
      { id: world.name, source: hash(source), frame: 0, depth, width, height, device, crop, entries },
      null,
      2,
    ) + '\n',
  )
})
