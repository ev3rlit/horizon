// A saved camera close enough to see the edge of each central survey.
// Repeat the exact same view with and without the outer elevation grid.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { parseWorld, serializeWorld, terrainProbe, surveyCamera } from 'everlight-engine/core'
import { compileExample } from '../../compile.mjs'
import { json, sha } from '../scripts/sequence/store.mjs'
import { browserTest } from './browser.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'
import assert from 'node:assert/strict'

const dir = process.env.OUT ?? 'artifacts/surround'
await mkdir(dir, { recursive: true })
const width = 1152,
  height = 480
const frames = [
  ['03-krossa', '산등성이 너머', 'mass-12', [9200, 804, -9800], [12750, 474, -10400], 1280],
  ['04-stokksnes', '만 너머의 절벽', 'coast-04', [3812, 359, -12650], [5410, 172, -15690], 950],
  ['05-landmannalaugar', '화산 지대 남쪽', 'fold-01', [4650, 616, 12800], [2950, 486, 15800], 1190],
]
const report = { width, height, results: [] }
const warnings = []
await browserTest(async (browser, url) => {
  report.browser = browser.version()
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  page.on('pageerror', (e) => warnings.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
      warnings.push(m.text().slice(0, 300))
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  report.device = await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/packages/engine/src/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const canvas = document.querySelector('canvas'),
      renderer = await ThreeRenderer.create(canvas, gl)
    renderer.resize(innerWidth, innerHeight)
    const runtime = new Runtime(renderer, generate)
    Object.assign(window, { runtime, canvas, renderer })
    return renderer.device
  }, process.env.GL === '1')
  for (const [id, label, reference, eye, target, cloudBase] of frames) {
    const source = await readFile('examples/studio/worlds/' + id + '.json', 'utf8')
    const world = parseWorld(source)
    const mark = { id: 'outer', label, reference, eye, target, fov: 39, frame: 0 }
    world.bookmarks.push(mark)
    world.environment.cloudBase = cloudBase
    const off = serializeWorld(world)
    world.terrain.elevation.surround = true
    const on = serializeWorld(world)
    const { terrain } = await compileExample(world)
    const [x, y, z] = eye
    const bed = terrainProbe(terrain, x, z).bed
    const clearance = y - Math.max(world.water?.level ?? -Infinity, bed)
    assert.ok(clearance > 25)
    const survey = surveyCamera(world, terrain)
    assert.ok(!survey.outside && !survey.noDirection && !survey.submerged)
    const counts = { centre: terrain.indices.length / 3, visible: terrain.surround.indices.length / 3 }
    await writeFile(join(dir, id + '.json'), on)
    await writeFile(join(dir, id + '-centre.json'), off)
    async function view(key, text, keep) {
      const result = await page.evaluate(
        async ({ text, keep }) => {
          await runtime.load(text, keep || { bookmark: 'outer' })
          const pose = runtime.manual.pose()
          const bed = runtime.terrain.bed(pose.eye[0], pose.eye[2])
          const start = performance.now()
          runtime.draw()
          const encoded = canvas.toDataURL().split(',')[1]
          return { pose, bed, encoded, readMs: performance.now() - start, ...renderer.stats }
        },
        { text, keep },
      )
      const { encoded, ...metrics } = result
      assert.deepEqual(warnings, [])
      assert.deepEqual(metrics.pose.eye, eye)
      assert.equal(metrics.bed, bed)
      const png = Buffer.from(encoded, 'base64')
      await writeFile(join(dir, id + '-' + key + '.png'), png)
      return { metrics: { ...metrics, sha: sha(png) }, png }
    }
    const a = await view('centre', off, false)
    const b = await view('surround', on, true)
    const c = await view('reloaded', on, false)
    const d = await view('restored', off, true)
    const result = {
      id,
      mark,
      source: sha(source),
      off: sha(off),
      on: sha(on),
      counts,
      bed,
      clearance,
      centre: a.metrics,
      surround: b.metrics,
      reloaded: c.metrics,
      restored: d.metrics,
      delta: measureRGB(a.png, b.png),
      fresh: compare(b.png, c.png),
      returned: compare(a.png, d.png),
    }
    const before = PNG.sync.read(a.png),
      after = PNG.sync.read(b.png)
    assert.deepEqual([after.width, after.height], [width, height])
    let changed = 0
    for (let i = 0; i < before.data.length; i += 4) {
      if ([0, 1, 2].some((k) => Math.abs(before.data[i + k] - after.data[i + k]) >= 8)) changed++
    }
    result.changed = changed
    console.log(id, bed, clearance, counts, 'changed', changed, result.delta.mean, result.delta.max)
    report.results.push(result)
    await writeFile(join(dir, 'results.json'), json(report))
  }
  await page.evaluate(() => runtime.dispose())
  assert.deepEqual(warnings, [])
})
for (const row of report.results) assert.ok(row.changed > width, row.id)
