import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import { browserTest } from './browser.mjs'

const out = process.env.OUT ?? 'artifacts/sky'
const width = 1440,
  height = 600
const views = [
  { world: '05-landmannalaugar', first: 156, rows: 212 },
  { world: '05-landmannalaugar', first: 710, rows: 218 },
  { world: '06-namib', first: 0, rows: 147 },
  { world: '03-krossa', first: 0, rows: 158 },
  { world: '04-stokksnes', first: 0, rows: 198 },
]
const variants = [
  { name: 'dense', steps: 180 },
  { name: 'adaptive', steps: 40 },
  { name: 'interleaved', steps: 40 },
  { name: 'ordered', steps: 40 },
  { name: 'middle', steps: 40 },
  { name: 'ordered48', steps: 48 },
]
await mkdir(out, { recursive: true })
// Hold density's spatial frequency cutoff constant across the quadratures.
// A higher sample count must not bring in an entirely different cloud.
// The reference, ordered and adaptive passes share the shipping resolve.
// Interleaved and middle retain the older five-tap reconstruction.
const fixture = {
  name: 'sky-sampling',
  enforce: 'pre',
  transform(src, id) {
    if (!id.endsWith('/src/three/weather.ts')) return
    const insert = 'const blurred = buffer'
    const patched = src
      .replace('  screenCoordinate,', '  interleavedGradientNoise, screenCoordinate,')
      .replace(
        'const maxSteps = skyPass ? 40 : 32',
        'const maxSteps = skyPass ? window.variant.steps : 32',
      )
      .replace(
        'skyPass ? skyOffset() : float(0.5)',
        `!skyPass ? float(.5)
        : window.variant.name==='interleaved'
          ? interleavedGradientNoise(screenCoordinate.xy).sub(.5).mul(.92).add(.5)
          : window.variant.name==='adaptive'||window.variant.name.startsWith('ordered') ? skyOffset() : float(.5)`,
      )
      .replace(
        'const adaptiveSky = skyPass',
        'const adaptiveSky = skyPass && window.variant.name==="adaptive"',
      )
      .replace(
        'const footprint = band.mul(',
        'const footprint = skyPass && !adaptiveSky ? segment.div(40) : band.mul(',
      )
      .replace(
        insert,
        `
        const bu=texel.mul(vec2(.66,.29)),bv=texel.mul(vec2(-.29,.66))
        const blurred = ['interleaved','middle'].includes(window.variant.name)
          ? buffer.mul(.36)
            .add(buffer.sample(screenUV.add(bu)).mul(.16))
            .add(buffer.sample(screenUV.sub(bu)).mul(.16))
            .add(buffer.sample(screenUV.add(bv)).mul(.16))
            .add(buffer.sample(screenUV.sub(bv)).mul(.16))
          : buffer`,
      )
    assert.equal(patched.split('window.variant.').length, 7)
    assert.equal(patched.split(', footprint)').length, 4)
    assert.equal(patched.split('skyPass && !adaptiveSky ? segment.div(40)').length, 2)
    return patched
  },
}
function error(image, reference, rows) {
  const diff = new Int16Array(width * rows * 3)
  for (let i = 0; i < width * rows; i++)
    for (let c = 0; c < 3; c++) diff[3 * i + c] = image[4 * i + c] - reference[4 * i + c]
  return diff
}
function stats(diff, previous, rows) {
  let total = 0,
    edge = 0,
    temporal = 0,
    over = 0
  const bins = new Uint32Array(256)
  for (let i = 0; i < diff.length; i++) {
    const e = diff[i]
    total += e * e
    bins[Math.abs(e)]++
    if (i % 3 === 0 && Math.max(Math.abs(e), Math.abs(diff[i + 1]), Math.abs(diff[i + 2])) >= 8) over++
    // Horizontal gradient of the residual at approximately one sky texel.
    if (Math.floor(i / 3) % width >= 3) edge += (e - diff[i - 9]) ** 2
    if (previous) temporal += (e - previous[i]) ** 2
  }
  let count = 0
  const p99 = bins.findIndex((n) => (count += n) >= diff.length * 0.99)
  return {
    rms: Math.sqrt(total / diff.length),
    p99,
    over,
    gradientRms: Math.sqrt(edge / ((width - 3) * rows * 3)),
    temporalRms: previous ? Math.sqrt(temporal / diff.length) : null,
  }
}
const errors = []
await browserTest(
  async (browser, url) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
        errors.push(m.text().slice(0, 360))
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
      const runtime = new Runtime(renderer, generate)
      Object.assign(window, { runtime, canvas, catalog })
      return renderer.device
    }, process.env.GL === '1')
    const results = []
    for (const { world, first, rows } of views) {
      const reference = new Map()
      // Compare additional cost and filter choices at the stress case.
      for (const variant of first === 156 ? variants : variants.slice(0, 4)) {
        await page.evaluate(
          async ({ world, variant }) => {
            window.variant = variant
            await runtime.load(catalog[world + '.json'])
          },
          { world, variant },
        )
        let previous
        for (const frame of [first, first + 1]) {
          const bytes = Buffer.from(
            await page.evaluate((frame) => {
              runtime.draw(runtime.frameAt(frame))
              return canvas.toDataURL().split(',')[1]
            }, frame),
            'base64',
          )
          await writeFile(out + '/' + world + '-' + variant.name + '-' + frame + '.png', bytes)
          const image = PNG.sync.read(bytes)
          assert.equal(image.width, width)
          assert.equal(image.height, height)
          assert.deepEqual(errors, [])
          if (variant.name === 'dense') {
            reference.set(frame, image.data)
            continue
          }
          const diff = error(image.data, reference.get(frame), rows)
          const row = { world, rows, ...variant, frame, ...stats(diff, previous, rows) }
          previous = diff
          results.push(row)
          console.log(
            world,
            variant.name,
            frame,
            row.rms.toFixed(3),
            row.gradientRms.toFixed(3),
            row.temporalRms?.toFixed(3),
            row.over,
          )
        }
      }
    }
    const record = { browser: browser.version(), device, width, height, reference: variants[0], results }
    await writeFile(out + '/results.json', JSON.stringify(record, null, 2) + '\n')
    await page.evaluate(() => runtime.dispose())
    for (const { world, first } of views) {
      const get = (name) =>
        results.find((r) => r.world === world && r.frame === first && r.name === name)
      // Also protect short sky rays and sparse cloud cover in the coastal worlds.
      assert.ok(get('adaptive').rms <= get('ordered').rms + 0.01, world)
      assert.ok(get('adaptive').gradientRms <= get('ordered').gradientRms + 0.01, world)
      if (world === '05-landmannalaugar') {
        assert.ok(get('adaptive').rms < get('ordered').rms)
        assert.ok(get('adaptive').gradientRms < get('ordered').gradientRms)
        const next = (name) =>
          results.find((r) => r.world === world && r.frame === first + 1 && r.name === name)
        assert.ok(next('adaptive').temporalRms < next('ordered').temporalRms)
      }
      assert.ok(get('ordered').gradientRms < get('interleaved').gradientRms, world)
      assert.ok(get('ordered').rms < get('interleaved').rms, world)
    }
  },
  [fixture],
)
