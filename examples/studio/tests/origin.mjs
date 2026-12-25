import { browserTest } from './browser.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { compare } from '../../../tests/pixels.mjs'
const output = process.env.OUT ?? 'artifacts/origin'
await mkdir(output, { recursive: true })
const width = 720,
  height = 300
const gl = process.env.GL === '1'
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width, height } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
      errors.push(m.text().slice(0, 300))
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  const { device, points, cell } = await page.evaluate(
    async ({ width, height, gl }) => {
      const { ThreeRenderer } = await import('/src/three/renderer.ts')
      const { Runtime, compile, originCell } = await import('/packages/engine/src/index.ts')
      const { catalog } = await import('/examples/studio/host/catalog.ts')
      const canvas = document.querySelector('canvas')
      const renderer = await ThreeRenderer.create(canvas, gl)
      renderer.resize(width, height)
      const runtime = new Runtime(renderer, async (w) => compile(w))
      const w = JSON.parse(catalog['00-rime.json'])
      w.render.terrainCells = 128
      w.terrain.relief = 20
      const b = originCell / 2
      const points = [
        [0, 130, 0],
        [49999.123, 130, 0],
        [-49999.123, 130, 0],
        [b, 130, 0],
        [0, b, 0],
        [0, 130, b],
      ]
      w.architecture.features = points.map(([x, y, z], i) => ({
        kind: 'spire',
        id: 'marker-' + i,
        base: [x, y - 130, z - 240],
        height: 380,
        width: 46,
        yaw: 12,
      }))
      w.camera = points.map(([x, y, z], i) => ({
        at: i * 3,
        eye: [x, y, z],
        target: [x, y, z - 240],
        fov: 52,
      }))
      await runtime.load(JSON.stringify(w))
      Object.assign(window, { renderer, runtime, canvas, w })
      return { device: renderer.device, points, cell: originCell }
    },
    { width, height, gl },
  )
  const report = {
    device,
    browser: browser.version(),
    cell,
    width,
    height,
    points,
    checks: [],
    boundaries: [],
  }
  const at = async (index, axis, mm) => {
    const sample = await page.evaluate(
      ({ index, axis, mm }) => {
        const current = runtime.frameAt(index * 72)
        if (mm) {
          current.pose.eye[axis] += mm / 1000
          current.pose.target[axis] += mm / 1000
        }
        const start = performance.now()
        runtime.draw(current)
        const submit = performance.now() - start
        return {
          submit,
          hit: runtime.pick(0, 0),
          memory: renderer.memory,
          image: canvas.toDataURL().split(',')[1],
        }
      },
      { index, axis, mm },
    )
    assert.equal(sample.hit, 'marker-' + index)
    return { ...sample, image: Buffer.from(sample.image, 'base64') }
  }
  const original = new Map()
  for (const i of [0, 1, 2, 3, 4, 5, 0, 2, 1, 4, 5, 3, 0]) {
    const { image, ...rest } = await at(i)
    if (!original.has(i)) {
      original.set(i, image)
      await writeFile(output + '/' + i + '.png', image)
    }
    const diff = compare(original.get(i), image)
    report.checks.push({ index: i, ...rest, diff })
  }
  // Keep lighting and time fixed. A 2 mm physical step straddles each seam.
  for (const i of [3, 4, 5]) {
    const a = await at(i, i - 3, -1),
      b = await at(i, i - 3, 1)
    const diff = compare(a.image, b.image)
    report.boundaries.push({ axis: 'XYZ'[i - 3], diff })
    console.log('boundary', 'XYZ'[i - 3], diff.mean, diff.p99)
  }
  // Edit geometry while the origin is distant and compare to a full reload.
  await page.evaluate(async () => {
    runtime.seekFrame(72)
    runtime.draw()
    w.architecture.features[1].height = 470
    await runtime.load(JSON.stringify(w), true)
  })
  const edited = await at(1)
  assert.ok(!original.get(1).equals(edited.image))
  await page.evaluate(async () => {
    await runtime.load(JSON.stringify(w))
  })
  report.reload = compare(edited.image, (await at(1)).image)
  await page.evaluate(() => runtime.dispose())
  assert.deepEqual(errors, [])
  console.log(
    device.api,
    'repeated returns',
    report.checks.length,
    'max mean',
    Math.max(...report.checks.map((r) => r.diff.mean)),
  )
  await writeFile(output + '/results.json', JSON.stringify(report, null, 2) + '\n')
})
