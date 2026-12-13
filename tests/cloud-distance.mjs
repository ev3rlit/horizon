// Render the same high-altitude view against two independent integration
// schedules. The fixture holds lighting, camera, world and post fixed between
// schedules. The fine reference resolves detail discarded by both candidates.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { parseArgs } from 'node:util'
import { PNG } from 'pngjs'
import assert from 'node:assert/strict'
import { browserTest } from './browser.mjs'
import { measureRGB } from './pixels.mjs'

const {
  values: { sweep },
} = parseArgs({ options: { sweep: { type: 'boolean' } } })
const dir = process.env.OUT ?? (sweep ? 'artifacts/cloud-sweep' : 'artifacts/cloud-distance')
await mkdir(dir, { recursive: true })
const sha = (data) => createHash('sha256').update(data).digest('hex')
const width = 720,
  height = 300
// The first three times were used to compare sampling parameters. The
// other pairs probe different cloud densities and camera orientations.
const calibration = [2496, 2640, 2784]
const framePairs = sweep ? calibration : [...calibration, 2400, 2544, 2688, 2879]
// Each pair is (near scale in metres, noise footprint / step length).
// Include the production setting as a control, with the same expressions
// as the production shader. The dense reference always uses its own step.
const candidates = [
  '320_1',
  '320_0.6',
  '320_0.25',
  '140_0.6',
  '600_0.5',
  '900_0.5',
  '600_1',
  '140_1',
  '600_0.25',
  '140_0.25',
  '1000_0.25',
  '100_0.10',
]
const source = JSON.parse(await readFile('docs/references/worlds/crossing-detail.json', 'utf8'))
// A light, fixed mesh is sufficient to reproduce the steep change of exit
// distance. Exclude mirror, moving water, foliage and shadow maps.
source.render.terrainCells = 96
source.render.passes = { reflections: false, shadows: false }
source.render.bloom = 0
source.water = null
delete source.terrain.elevation.surround
delete source.environment.cloudBase
delete source.meadows
delete source.rocks
const text = JSON.stringify(source)
const fixture = {
  name: 'cloud-distance',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/src/three/weather.ts')) return
    const local = 'const local = smoothstep('
    const origin = 'const begin = start.add('
    const step = 'const ds = mix('
    const shift = 'const shift = skyPass ? skyOffset() : float(0.5)'
    for (const pattern of [local, origin, step, shift]) assert.equal(code.split(pattern).length, 2)
    if (sweep) {
      code = code
        .replace(
          'const scale = 140',
          `const [scale,footprintRatio] = (window.rule==='dense'?'140_0.25':window.rule).split('_').map(Number)`,
        )
        .replace('local.mul(-0.75)', 'local.mul(footprintRatio - 1)')
      assert.equal(code.split('footprintRatio').length, 3)
    }
    const result = code
      .replace(
        'const maxSteps = skyPass ? 40 : 32',
        'const dense=window.rule==="dense";const original=window.rule==="linear";const maxSteps=dense?1000:skyPass?40:32',
      )
      .replace(origin, 'const begin = dense?start.add(float(i).mul(24)):start.add(')
      .replace(step, 'const ds = dense?float(24):mix(')
      .replace(local, 'const local = original||dense?float(0):smoothstep(')
      .replace(shift, 'const shift = !dense&&skyPass?skyOffset():float(0.5)')
      .replace(
        'const step = skyPass ? local.equal(0).select(ds, clipped) : clipped',
        'const step = !dense&&skyPass ? local.equal(0).select(ds,clipped):clipped',
      )
    assert.equal(result.split('!dense&&skyPass').length, 3)
    return result
  },
}
const report = { width, height, world: sha(text), referenceStepMetres: 24, records: [] }
function residual(frame, gold, previous) {
  const a = PNG.sync.read(frame),
    b = PNG.sync.read(gold)
  assert.deepEqual([a.width, a.height], [width, height])
  const diff = new Int16Array(width * height * 3)
  let sum = 0,
    vertical = 0,
    temporal = 0
  for (let i = 0; i < width * height; i++)
    for (let c = 0; c < 3; c++) {
      const k = 3 * i + c
      const v = (diff[k] = a.data[i * 4 + c] - b.data[i * 4 + c])
      sum += v * v
      if (i >= width) vertical += (v - diff[k - 3 * width]) ** 2
      if (previous) temporal += (v - previous[k]) ** 2
    }
  return {
    diff,
    rms: Math.sqrt(sum / diff.length),
    verticalRms: Math.sqrt(vertical / ((height - 1) * width * 3)),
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
    await page.goto(url + '/tests/bench.html')
    report.browser = browser.version()
    report.device = await page.evaluate(
      async ({ gl, text }) => {
        const { ThreeRenderer } = await import('/src/three/renderer.ts')
        const { Runtime } = await import('/src/engine/runtime.ts')
        const { generate } = await import('/src/host/worker.ts')
        const canvas = document.querySelector('canvas')
        const gpu = await ThreeRenderer.create(canvas, gl)
        gpu.resize(innerWidth, innerHeight)
        let builds = 0,
          stages = 0
        const prepare = gpu.prepare.bind(gpu)
        gpu.prepare = (...args) => {
          stages++
          return prepare(...args)
        }
        const engine = new Runtime(gpu, (...args) => {
          builds++
          return generate(...args)
        })
        Object.assign(window, { engine, canvas, text, counts: () => [builds, stages] })
        return gpu.device
      },
      { gl: process.env.GL === '1', text },
    )
    async function draw(frame, tag) {
      const { encoded, counts } = await page.evaluate((frame) => {
        engine.draw(engine.frameAt(frame))
        return { encoded: canvas.toDataURL().split(',')[1], counts: window.counts() }
      }, frame)
      assert.deepEqual(errors, [])
      const bytes = Buffer.from(encoded, 'base64')
      await writeFile(join(dir, tag + '-' + frame + '.png'), bytes)
      return { bytes, sha: sha(bytes), counts }
    }
    const dense = new Map()
    for (const rule of ['dense', ...(sweep ? candidates : ['linear', 'anchored'])]) {
      await page.evaluate(async (rule) => {
        window.rule = rule
        await engine.load(text, { frame: 0 })
      }, rule)
      for (const first of framePairs) {
        let previous
        for (const frame of [first, first + 1]) {
          const a = await draw(frame, rule)
          if (rule === 'dense') {
            dense.set(frame, a)
            continue
          }
          const b = dense.get(frame)
          const { diff, ...error } = residual(a.bytes, b.bytes, previous)
          previous = diff
          report.records.push({ rule, frame, capture: a.sha, reference: b.sha, ...error })
          console.log(
            rule,
            frame,
            error.rms.toFixed(3),
            error.verticalRms.toFixed(3),
            error.temporalRms?.toFixed(3),
          )
        }
      }
    }
    if (sweep) {
      report.scores = candidates
        .map((rule) => {
          const frames = report.records.filter((row) => row.rule === rule)
          assert.equal(frames.length, calibration.length * 2)
          const meanRms = frames.reduce((s, row) => s + row.rms, 0) / frames.length
          return { rule, meanRms }
        })
        .sort((a, b) => a.meanRms - b.meanRms)
      console.table(report.scores)
      await page.evaluate(() => engine.dispose())
      assert.deepEqual(errors, [])
      return
    }
    const frame = framePairs[0]
    const a = await draw(frame, 'before')
    const lift = async (base) =>
      page.evaluate(async (base) => {
        const state = JSON.parse(text)
        if (base !== null) state.environment.cloudBase = base
        await engine.load(JSON.stringify(state), true)
      }, base)
    await lift(1450)
    const b = await draw(frame, 'elevated')
    await lift(null)
    const c = await draw(frame, 'restored')
    assert.deepEqual(b.counts, a.counts)
    assert.deepEqual(c.counts, a.counts)
    const delta = measureRGB(a.bytes, b.bytes),
      reset = measureRGB(a.bytes, c.bytes)
    report.edit = { frame, counts: a.counts, hashes: [a.sha, b.sha, c.sha], delta, reset }
    assert.ok(delta.mean > 1 && reset.mean < 0.1 && reset.p99 <= 1)
    await page.evaluate(() => engine.dispose())
    assert.deepEqual(errors, [])
  },
  [fixture],
)
await writeFile(join(dir, 'results.json'), JSON.stringify(report, null, 2) + '\n')
if (!sweep)
  for (const metric of ['rms', 'verticalRms', 'temporalRms']) {
    const sum = (rule) =>
      report.records.filter((row) => row.rule === rule).reduce((s, row) => s + (row[metric] ?? 0), 0)
    assert.ok(sum('anchored') < sum('linear'), metric)
  }
