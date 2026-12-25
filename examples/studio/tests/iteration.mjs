import { browserTest } from './browser.mjs'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { normalizePath } from 'vite'

// Repeat actual Vite file saves. The measured interval starts inside Studio
// after module delivery, and ends on first draw submission, before readback.
const paths = ['01-boreal.json', '02-solace.json']
const files = new Map()
for (const id of paths) {
  const file = normalizePath(resolve('examples/studio/worlds', id))
  files.set(file, await readFile(file, 'utf8'))
}
const fixture = {
  name: 'iteration-source',
  enforce: 'pre',
  load(id) {
    const file = id.split('?')[0]
    if (files.has(file) && id.includes('raw')) return 'export default ' + JSON.stringify(files.get(file))
  },
}
const output = process.env.OUT ?? 'artifacts/iteration'
const gl = process.env.GL === '1'
const rebuild = process.env.REBUILD === '1'
const count = Number(process.env.SAVES ?? 10)
assert.ok(Number.isInteger(count) && count >= 1 && count <= 1000)
const width = 960,
  height = 480
const results = []
await mkdir(output, { recursive: true })
await browserTest(
  async (browser, url, server) => {
    const page = await browser.newPage({ viewport: { width, height } })
    const errors = []
    let workers = 0
    page.on('worker', () => workers++)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
        errors.push(m.text().slice(0, 300))
    })
    await page.goto(url + '/examples/studio/tests/bench.html?world=01-boreal.json')
    const meta = await page.evaluate(
      async ({ gl, rebuild }) => {
        const { ThreeRenderer } = await import('/src/three/renderer.ts')
        const { Studio } = await import('/examples/studio/app/controller.ts')
        const canvas = document.querySelector('canvas')
        canvas.style.cssText = 'width:100vw;height:100vh'
        const renderer = await ThreeRenderer.create(canvas, gl)
        // Count automatic Stage submissions separately from the readback.
        // Disable reuse in the control group without changing any world data.
        window.submissions = 0
        const prepare = renderer.prepare.bind(renderer)
        renderer.prepare = (world, data) => {
          const stage = prepare(world, data)
          if (rebuild) {
            delete stage.canReuse
            delete stage.edit
          }
          const draw = stage.draw.bind(stage)
          stage.draw = (frame) => {
            window.submissions++
            draw(frame)
          }
          return stage
        }
        window.studio = new Studio(canvas, renderer, () => {})
        window.snapshot = async () => {
          studio.engine.draw()
          const blob = await new Promise((resolve) => canvas.toBlob(resolve))
          return Array.from(
            new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())),
          )
            .map((n) => n.toString(16).padStart(2, '0'))
            .join('')
        }
        const adapter = renderer.device.name
        return { backend: renderer.backend, adapter, rebuild }
      },
      { gl, rebuild },
    )
    const ready = async (name) => {
      await page.waitForFunction(
        (name) => studio.error || (!studio.loading && studio.engine.world?.name === name),
        name,
      )
      const result = await page.evaluate(async () => {
        if (studio.error) throw new Error(studio.error)
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const submissions = window.submissions
        const hash = await snapshot()
        window.submissions = 0
        return { ms: studio.generation, hash, submissions }
      })
      return result
    }
    for (const [i, id] of paths.entries()) {
      const file = normalizePath(resolve('examples/studio/worlds', id))
      const doc = JSON.parse(files.get(file))
      if (i) await page.evaluate((id) => studio.load(id), id)
      await ready(doc.name)
      await page.evaluate(() => studio.seek(9))
      const save = async () => {
        files.set(file, JSON.stringify(doc))
        server.watcher.emit('change', file)
        return ready(doc.name)
      }
      doc.name = id + ' warmup'
      let previous = await save()
      const times = []
      const draws = []
      const start = workers
      for (let j = 0; j < count; j++) {
        doc.name = id + ' ' + j
        doc.render.exposure = j % 2 ? 1.05 : 0.7
        doc.camera[1].fov = 45 + (j % 10)
        doc.environment.haze = j % 2 ? 0.8 : 1.1
        const sample = await save()
        assert.notEqual(sample.hash, previous.hash)
        times.push(Number(sample.ms.toFixed(3)))
        draws.push(sample.submissions)
        previous = sample
      }
      const editWorkers = workers - start
      const sorted = [...times].sort((a, b) => a - b)
      const summary = {
        id,
        editWorkers,
        submissions: draws.reduce((a, b) => a + b, 0),
        p50: sorted[Math.ceil(count * 0.5) - 1],
        p95: sorted[Math.ceil(count * 0.95) - 1],
      }
      console.log(summary)
      assert.ok(
        draws.every((n) => n === 1),
        'Expected one idle frame per save: ' + draws.join(', '),
      )
      assert.equal(editWorkers, rebuild ? count : 0, 'Unexpected number of generations for frame edits')
      await page.evaluate(async () => {
        await studio.load(studio.active)
        studio.seek(9)
      })
      const forced = await ready(doc.name)
      assert.equal(workers - start - editWorkers, 1, 'Explicit reload must rebuild')
      assert.equal(forced.hash, previous.hash, 'Saved frame differed from an explicit full rebuild')
      const before = workers
      doc.seed++
      doc.name = id + ' new terrain'
      const terrain = await save()
      assert.notEqual(terrain.hash, previous.hash)
      assert.equal(workers - before, 1, 'A new seed must trigger one generation')
      results.push({
        ...summary,
        ms: times,
        editHash: previous.hash,
        rebuiltHash: forced.hash,
        terrainHash: terrain.hash,
      })
    }
    await page.evaluate(() => studio.dispose())
    assert.deepEqual(errors, [])
    await writeFile(
      output + '/results.json',
      JSON.stringify(
        { meta: { ...meta, version: browser.version(), width, height, count }, results },
        null,
        2,
      ) + '\n',
    )
  },
  [fixture],
)
