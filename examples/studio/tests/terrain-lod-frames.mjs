// Controlled test-only replacement of the drawing index. All terrain
// queries, normals, instances and material graphs stay fixed.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { browserTest } from './browser.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'
import { sha, number, json } from '../scripts/sequence/store.mjs'

const source = await readFile('docs/references/worlds/crossing-detail.json', 'utf8')
const out = process.env.OUT ?? 'artifacts/lod'
const cpu = JSON.parse(await readFile(join(out, 'selection.json'), 'utf8'))
assert.equal(cpu.source, sha(source))
const { width, height, keep } = cpu
const folder = join(out, 'frames')
// Include the three worst silhouette transitions in the CPU survey.
const frames = [0, 384, 1056, 1104, 1152, 1200, 1440, 2400, 2880]
await mkdir(folder, { recursive: true })
const report = { source: sha(source), width, height, keep, views: [] }
let patched = 0
const replacement = {
  name: 'test-index-selection',
  enforce: 'pre',
  transform(code, file) {
    if (!file.endsWith('/src/three/geometry.ts')) return
    const before = 'scene.add(...meshes(candidate))'
    assert.equal(code.split(before).length, 2)
    patched++
    report.original = sha(code)
    const result = code.replace(
      before,
      before +
        `
const drawing=candidate.land.geometry
drawing.index.array=drawing.index.array.slice()
window.experiment={terrain:next.terrain,drawing}`,
    )
    report.modified = sha(result)
    return result
  },
}
function difference(a, b) {
  const stats = measureRGB(a, b)
  const x = PNG.sync.read(a),
    y = PNG.sync.read(b)
  const counts = [0, 0, 0, 0]
  const thresholds = [1, 4, 16, 64]
  let worst
  for (let j = 0; j < x.data.length; j += 4) {
    let max = 0
    for (let k = 0; k < 3; k++) max = Math.max(max, Math.abs(x.data[j + k] - y.data[j + k]))
    if (max === stats.max && !worst) worst = [(j >> 2) % x.width, Math.floor(j / 4 / x.width)]
    for (let i = 0; i < counts.length; i++) if (max >= thresholds[i]) counts[i]++
  }
  return {
    ...stats,
    changed: counts[0],
    atLeast4: counts[1],
    atLeast16: counts[2],
    atLeast64: counts[3],
    worst,
  }
}
const errors = []
await browserTest(
  async (browser, url) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (
        m.type() === 'error' ||
        /GPUValidationError|shader error|GL_INVALID|INVALID_OPERATION/i.test(m.text())
      )
        errors.push(m.text().slice(0, 300))
    })
    await page.goto(url + '/examples/studio/tests/bench.html')
    report.browser = browser.version()
    report.device = await page.evaluate(
      async ({ gl, source, keep }) => {
        const { ThreeRenderer } = await import('/src/three/renderer.ts')
        const { Runtime } = await import('/packages/engine/src/index.ts')
        const { generate } = await import('/src/host/worker.ts')
        const { makeSelector } = await import('/examples/studio/scripts/lod/selection.mjs')
        const { segment } = await import('/examples/studio/scripts/lod/route.mjs')
        const canvas = document.querySelector('canvas')
        const gpu = await ThreeRenderer.create(canvas, gl)
        gpu.resize(innerWidth, innerHeight)
        const runtime = new Runtime(gpu, generate)
        // This experiment replaces the entire index with a moving selection.
        const documentWorld = JSON.parse(source)
        documentWorld.render.passes = { ...documentWorld.render.passes, terrainCulling: false }
        await runtime.load(JSON.stringify(documentWorld))
        await gpu.submitted()
        const { terrain, drawing } = window.experiment
        const selector = makeSelector(terrain)
        const spans = runtime.world.camera.slice(0, -1).map((_, i) => ({
          ...segment(runtime.world.camera, i, innerWidth, innerHeight),
          keep,
          pixels: 1,
        }))
        const precomputed = selector.select(spans).indices.slice()
        const { index } = drawing
        if (index.array === terrain.surround.indices) throw Error('shared index')
        window.closeLOD = () => runtime.dispose()
        window.testLOD = async (frame, i, pixels) => {
          runtime.seekFrame(frame)
          const begin = performance.now()
          const indices = i < 0 ? precomputed : selector.select({ ...spans[i], pixels }).indices
          const selected = performance.now()
          index.array.set(indices)
          index.clearUpdateRanges()
          index.addUpdateRange(0, indices.length)
          drawing.setDrawRange(0, indices.length)
          index.needsUpdate = true
          const copied = performance.now()
          const png = await runtime.capture({ frame })
          const read = performance.now()
          const base64 = await new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result.split(',')[1])
            reader.onerror = () => reject(reader.error)
            reader.readAsDataURL(new Blob([png], { type: 'image/png' }))
          })
          return {
            base64,
            triangles: indices.length / 3,
            bytes: indices.byteLength,
            selectMs: selected - begin,
            copyMs: copied - selected,
            captureMs: read - copied,
            stats: gpu.stats,
          }
        }
        return gpu.device
      },
      { source, keep, gl: process.env.GL === '1' },
    )
    assert.ok(patched > 0)
    assert.deepEqual(errors, [])
    for (const frame of frames) {
      const i = Math.min(cpu.segments.length - 1, frame / 48)
      const row = { frame, i, images: {}, delta: {}, handoff: {} }
      async function draw(tag, index, pixels) {
        const { base64, ...stats } = await page.evaluate(
          ({ frame, index, pixels }) => window.testLOD(frame, index, pixels),
          { frame, index, pixels },
        )
        assert.deepEqual(errors, [])
        const png = Buffer.from(base64, 'base64')
        const expected =
          index < 0
            ? cpu.static.triangles
            : pixels === 0
              ? cpu.full
              : cpu.segments[index][pixels].triangles
        assert.equal(stats.triangles, expected)
        assert.equal(stats.bytes, 12 * expected)
        const name = number(frame) + '-' + tag + '.png'
        await writeFile(join(folder, name), png)
        row.images[tag] = { index, pixels, name, sha: sha(png), ...stats }
        return png
      }
      const full = await draw('full', i, 0)
      if (frame % 120 === 0 && process.env.CHECKPOINTS) {
        const original = await readFile(join(process.env.CHECKPOINTS, 'frames', number(frame) + '.png'))
        row.checkpoint = difference(original, full)
        assert.ok(row.checkpoint.mean <= 0.5 && row.checkpoint.p99 <= 3)
      }
      row.delta.static = difference(full, await draw('static', -1, 1))
      assert.ok(row.images.static.stats.triangles < row.images.full.stats.triangles)
      const interior = frame > 0 && frame < 2880
      for (const p of [0.5, 1, 2]) {
        const tag = 'p' + p
        const candidate = await draw(tag, i, p)
        const diff = difference(full, candidate)
        assert.ok(diff.sigma > 12)
        assert.ok(row.images[tag].stats.triangles < row.images.full.stats.triangles)
        row.delta[tag] = diff
        if (interior) {
          const prior = await draw('previous-' + tag, i - 1, p)
          row.handoff[tag] = difference(prior, candidate)
        }
        console.log(
          '#' + frame,
          tag,
          row.images[tag].triangles,
          'mean',
          diff.mean.toFixed(4),
          'p99',
          diff.p99,
          'worst',
          diff.max,
          'pixels >=16',
          diff.atLeast16,
          'at cut',
          row.handoff[tag]?.mean.toFixed(4) ?? '-',
        )
      }
      row.reset = difference(full, await draw('restore', i, 0))
      assert.ok(row.reset.mean <= 0.5 && row.reset.p99 <= 3)
      report.views.push(row)
      await writeFile(join(out, 'frames.json'), json(report))
    }
    await page.evaluate(() => window.closeLOD())
    assert.deepEqual(errors, [])
  },
  [replacement],
)
