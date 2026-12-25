// A short camera/parallax regression, not a realtime recording or export API.
// The host and canvas never change. Inputs are consecutive absolute 24 Hz samples.
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { checkTools, encode } from '../scripts/sequence/encode.mjs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { compare } from '../../../tests/pixels.mjs'
import { browserTest } from './browser.mjs'

const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const width = 1920,
  height = 800,
  fps = 24
const terrain = process.argv.includes('--terrain')
const landscape = process.argv.includes('--landscape')
const alpine = process.argv.includes('--alpine')
assert.ok([terrain, landscape, alpine].filter(Boolean).length <= 1, '하나의 시퀀스를 선택하세요.')
const root = process.env.REEL_ROOT ?? 'artifacts'
const dir = join(
  root,
  alpine ? 'alpine-reel' : landscape ? 'landscape-reel' : terrain ? 'terrain-reel' : 'reel',
)
const file = join(
  root,
  'everlight-engine-' +
    version +
    (alpine
      ? '-alpine.mp4'
      : landscape
        ? '-landscape.mp4'
        : terrain
          ? '-terrain-check.mp4'
          : '-camera-check.mp4'),
)
const encoding = checkTools()
const shots = alpine
  ? [
      { id: '07-jungfrau', first: 0, check: 186 },
      { id: '08-romsdalen', first: 0, check: 516 },
    ]
  : landscape
    ? [
        { id: '06-namib', first: 0, check: 0 },
        { id: '05-landmannalaugar', first: 0, check: 156 },
      ]
    : terrain
      ? [
          { id: '03-krossa', first: 0, check: 24 },
          { id: '03-krossa', first: 420, check: 480 },
          { id: '04-stokksnes', first: 192, check: 240 },
          { id: '05-landmannalaugar', first: 96, check: 156 },
        ]
      : [
          { id: '00-rime', first: 0, check: 0 },
          { id: '01-boreal', first: 192, check: 240 },
          { id: '02-solace', first: 144, check: 192 },
        ]
const count = (landscape || alpine ? 30 : 4) * fps
await mkdir(dir, { recursive: true })
let report = { version, encoding, width, height, fps, count: count * shots.length, shots: [] }
const signatures = new Set()
function brightness(bytes) {
  const image = PNG.sync.read(bytes)
  assert.equal(image.width, width)
  assert.equal(image.height, height)
  let sum = 0,
    squares = 0,
    n = 0
  for (let y = 0; y < height; y += 8)
    for (let x = 0; x < width; x += 8) {
      const i = (x + y * width) * 4
      const y8 = image.data[i] * 0.2126 + image.data[i + 1] * 0.7152 + image.data[i + 2] * 0.0722
      sum += y8
      squares += y8 * y8
      n++
    }
  return { mean: sum / n, sigma: Math.sqrt(squares / n - (sum / n) ** 2) }
}
if (process.argv.includes('--encode-only')) {
  // Re-encode only an intact, previously measured set of raw frames.
  const previous = JSON.parse(await readFile(join(dir, 'results.json'), 'utf8'))
  for (const key of ['version', 'width', 'height', 'fps', 'count'])
    assert.equal(previous[key], report[key])
  assert.equal(previous.shots.length, shots.length)
  for (const [k, { id, first, check }] of shots.entries()) {
    const shot = previous.shots[k]
    assert.equal(shot.id, id)
    assert.equal(shot.first, first)
    assert.equal(shot.last, first + count - 1)
    assert.equal(shot.control.frame, check)
    const sequence = createHash('sha256')
    for (let i = 0; i < count; i++) {
      const index = k * count + i
      const bytes = await readFile(join(dir, String(index).padStart(4, '0') + '.png'))
      const hash = createHash('sha256').update(bytes).digest('hex')
      assert.ok(!signatures.has(hash), 'duplicate frame ' + index)
      signatures.add(hash)
      sequence.update(hash)
    }
    assert.equal(sequence.digest('hex'), shot.sequenceHash)
  }
  report = { ...previous, encoding }
} else
  await browserTest(async (browser, url) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    const errors = []
    page.on('console', (m) => {
      if (
        m.type() === 'error' ||
        /GPUValidationError|GL_INVALID|INVALID_OPERATION|shader error/i.test(m.text())
      )
        errors.push(m.text().slice(0, 300))
    })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(url + '/examples/studio/tests/bench.html')
    report.browser = browser.version()
    report.device = await page.evaluate(async (gl) => {
      const { ThreeRenderer } = await import('/src/three/renderer.ts')
      const { Runtime } = await import('/packages/engine/src/index.ts')
      const { generate } = await import('/src/host/worker.ts')
      const { catalog } = await import('/examples/studio/host/catalog.ts')
      const canvas = document.querySelector('canvas')
      const renderer = await ThreeRenderer.create(canvas, gl)
      renderer.resize(innerWidth, innerHeight)
      const runtime = new Runtime(renderer, generate)
      Object.assign(window, { runtime, catalog, canvas })
      return renderer.device
    }, process.env.GL === '1')
    console.log(report.device.api, report.device.name)
    let index = 0
    for (const { id, first, check } of shots) {
      const shot = await page.evaluate(
        async ({ id, first, count }) => {
          await runtime.load(catalog[id + '.json'])
          if (canvas !== document.querySelector('canvas')) throw new Error('캔버스가 바뀌었습니다.')
          const last = first + count - 1
          const start = runtime.frameAt(first).pose.eye,
            end = runtime.frameAt(last).pose.eye
          return { id, first, last, start, end, seed: runtime.world.seed }
        },
        { id, first, count },
      )
      assert.notDeepEqual(shot.start, shot.end)
      const sequence = createHash('sha256')
      const samples = []
      for (let frame = first; frame < first + count; frame++) {
        const pixels = await page.evaluate((i) => {
          runtime.draw(runtime.frameAt(i))
          return canvas.toDataURL('image/png').split(',')[1]
        }, frame)
        const bytes = Buffer.from(pixels, 'base64')
        const { mean, sigma } = brightness(bytes)
        assert.ok(sigma > 12, 'empty frame ' + frame)
        samples.push({ mean, sigma })
        const hash = createHash('sha256').update(bytes).digest('hex')
        assert.ok(!signatures.has(hash), 'duplicate frame ' + frame)
        signatures.add(hash)
        sequence.update(hash)
        if (frame === check) {
          const png = await page.evaluate(async (frame) => {
            const buffer = await runtime.capture({ frame, quality: 'preview' })
            return new Promise((ok, fail) => {
              const reader = new FileReader()
              reader.onload = () => ok(reader.result.split(',')[1])
              reader.onerror = fail
              reader.readAsDataURL(new Blob([buffer], { type: 'image/png' }))
            })
          }, frame)
          shot.control = { frame, ...compare(bytes, Buffer.from(png, 'base64')) }
        }
        assert.deepEqual(errors, [])
        if (index % fps === 0) console.log(id, '#' + frame, index + '/' + report.count)
        await writeFile(join(dir, String(index++).padStart(4, '0') + '.png'), bytes)
      }
      shot.minSigma = Math.min(...samples.map((s) => s.sigma))
      shot.maxMeanStep = Math.max(...samples.slice(1).map((s, i) => Math.abs(s.mean - samples[i].mean)))
      shot.sequenceHash = sequence.digest('hex')
      report.shots.push(shot)
    }
    await page.evaluate(() => runtime.dispose())
    assert.deepEqual(errors, [])
    assert.equal(index, report.count)
  })
const encoded = await encode(
  dir,
  { width, height, fps, start: 0, end: report.count, stride: 1 },
  encoding,
  { pattern: '%04d.png', destination: file },
)
report.stream = encoded.stream
report.sha256 = encoded.sha256
await writeFile(join(dir, 'results.json'), JSON.stringify(report, null, 2) + '\n')
console.log('PASS', file, report.count, 'unique frames')
