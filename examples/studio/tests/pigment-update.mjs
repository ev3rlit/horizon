// Change one pigment per draw at the same time and camera. Instrument
// prepare() and the geometry provider rather than inferring work from FPS.
import { join } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { browserTest } from './browser.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'
import { parseWorld, setPigment } from 'everlight-engine/core'
const out = process.env.OUT ?? 'artifacts/pigment-update'
const cases = [
  ['03-krossa', 0, { rock: '#814128', high: '#408754', water: '#317997', sediment: '#b5764a' }],
  ['04-stokksnes', 0, { sand: '#905641' }],
  ['05-landmannalaugar', 156, { oxide: '#764084', tuff: '#d58948' }],
  ['00-rime', 0, { rock: '#743326', high: '#93bebb', water: '#538566' }],
]
await mkdir(out, { recursive: true })
const width = 960,
  height = 400
const errors = [],
  results = []
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
      errors.push(m.text().slice(0, 320))
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  const device = await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/packages/engine/src/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const canvas = document.querySelector('canvas')
    const renderer = await ThreeRenderer.create(canvas, gl)
    renderer.resize(innerWidth, innerHeight)
    const work = { stages: 0, compiles: 0, meshes: 0 }
    const prepare = renderer.prepare.bind(renderer)
    renderer.prepare = (...args) => {
      work.stages++
      return prepare(...args)
    }
    const compiler = async (world, signal, previous) => {
      work.compiles++
      const data = await generate(world, signal, previous)
      if (data.terrain !== previous?.data.terrain) work.meshes++
      return data
    }
    const runtime = new Runtime(renderer, compiler)
    Object.assign(window, { canvas, work, runtime })
    return renderer.device
  }, process.env.GL === '1')
  for (const [id, frame, edits] of cases) {
    const doc = parseWorld(await readFile('examples/studio/worlds/' + id + '.json', 'utf8'))
    const capture = async (label, edit) => {
      const stats = await page.evaluate(
        async ({ source, frame, edit }) => {
          work.stages = work.compiles = work.meshes = 0
          const start = performance.now()
          let live = false
          if (edit) {
            live = runtime.update(source)
            if (live) runtime.draw()
            else if (!(await runtime.load(source, true))) throw Error('색 변경 취소')
          } else {
            if (!(await runtime.load(source))) throw Error('월드 준비 취소')
            runtime.seekFrame(frame)
            runtime.draw()
          }
          const submit = performance.now()
          const uri = canvas.toDataURL()
          return {
            live,
            ...work,
            submitMs: submit - start,
            readbackMs: performance.now() - submit,
            time: runtime.clock.time,
            uri,
          }
        },
        { source: JSON.stringify(doc), edit, frame },
      )
      assert.deepEqual(errors, [])
      assert.ok(Math.abs(stats.time - frame / 24) < 1e-7)
      const { uri, ...timing } = stats
      const png = Buffer.from(uri.split(',')[1], 'base64')
      await writeFile(join(out, id + '-' + label + '.png'), png)
      return { png, timing }
    }
    const initial = await capture('original', false)
    let current = initial.png
    const steps = []
    for (const [key, color] of Object.entries(edits)) {
      setPigment(doc, key, color)
      const { png, timing } = await capture(key, true)
      const delta = measureRGB(current, png)
      assert.ok(delta.max > 0, id + ' → ' + key + ' has no visible effect')
      steps.push({ key, color, ...timing, delta, sha256: hash(png) })
      console.log(
        id,
        key,
        timing.live,
        timing.stages,
        timing.meshes,
        timing.submitMs.toFixed(2),
        'ms · Δ',
        delta.mean.toFixed(3),
      )
      current = png
    }
    const fresh = await capture('cold', false)
    const repeated = compare(current, fresh.png)
    results.push({ id, frame, initial: hash(initial.png), steps, reloaded: hash(fresh.png), repeated })
    await writeFile(
      join(out, 'results.json'),
      JSON.stringify({ width, height, device, results }, null, 2) + '\n',
    )
  }
  await page.evaluate(() => runtime.dispose())
  assert.deepEqual(errors, [])
})
for (const { steps } of results)
  for (const step of steps) {
    assert.ok(step.live)
    assert.equal(step.stages, 0)
    assert.equal(step.compiles, 0)
    assert.equal(step.meshes, 0)
  }
