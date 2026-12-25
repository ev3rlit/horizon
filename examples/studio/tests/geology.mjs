import { browserTest } from './browser.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { measureRGB } from '../../../tests/pixels.mjs'

const out = process.env.OUT ?? 'artifacts/next/geology'
await mkdir(out, { recursive: true })
const width = Number(process.env.WIDTH ?? 1200),
  height = Number(process.env.HEIGHT ?? 500)
const pages = Number(process.env.PAGES ?? 1024)
const cells = Number(process.env.CELLS ?? 832)
const gl = process.argv.includes('--gl'),
  debug = process.argv.includes('--clusters')
const cycling = process.argv.includes('--cycles')
const circuit = ['stones', 'outcrop', 'strata', 'valley']
const ids = cycling
  ? Array.from({ length: 6 }, () => circuit).flat()
  : (process.env.VIEWS?.split(',') ?? [...circuit, 'outcrop'])
await browserTest(async (browser, url) => {
  const errors = [],
    requests = new Map()
  const page = await browser.newPage({ viewport: { width, height } })
  page.on('console', (msg) => {
    if (
      msg.type() === 'error' ||
      /GPUValidationError|TSL:|recursion detected|Invalid ShaderModule|untypeable|invalid bind group|shader error/i.test(
        msg.text(),
      )
    ) {
      if (errors.length < 8) console.error(msg.text().slice(0, 640))
      errors.push(msg.text().slice(0, 175))
    }
  })
  page.on('pageerror', (err) => {
    console.error(err.message)
    errors.push(err.message)
  })
  page.on('response', (r) => {
    if (!r.url().includes('.avg') || !r.request().headers().range) return
    const name = new URL(r.url()).pathname.split('/').at(-1)
    if (!requests.has(name)) requests.set(name, [])
    requests.get(name).push(r.status())
  })
  await page.goto(url + '/examples/studio/tests/bench.html')
  if (process.argv.includes('--full')) {
    const report = await page.evaluate(async () =>
      (await import('/examples/studio/tests/direct-kernel.ts')).verifyScans(
        document.createElement('canvas'),
      ),
    )
    console.log(
      'Full scan submissions',
      report.map((r) => [r.id, r.triangles, r.leaves]),
    )
    assert.equal(
      report.reduce((sum, r) => sum + r.triangles, 0),
      2829072,
    )
    assert.deepEqual(errors, [])
    await writeFile(join(out, 'all-faces.json'), JSON.stringify(report, null, 2))
    requests.clear()
  }
  const config = {
    gl,
    pages,
    cells,
    debug,
    terrain: process.argv.includes('--terrain'),
    micro: process.argv.includes('--micro'),
    capture: process.argv.includes('--capture'),
    flow: process.argv.includes('--flow'),
    cycling,
  }
  const status = await page.evaluate(
    async ({ gl, pages, cells, debug, terrain, micro, capture, flow }) => {
      const { ThreeRenderer } = await import('/src/three/renderer.ts')
      const { Runtime } = await import('/packages/engine/src/index.ts')
      const { generate } = await import('/src/host/worker.ts')
      const { catalog } = await import('/examples/studio/host/catalog.ts')
      const { romsdalenScans, surveyViews } = await import('/examples/studio/host/geology.ts')
      const canvas = document.querySelector('canvas')
      const gpu = await ThreeRenderer.create(canvas, gl, true)
      const engine = new Runtime(gpu, generate)
      gpu.resize(innerWidth, innerHeight)
      const world = JSON.parse(catalog['08-romsdalen.json'])
      world.render.terrainCells = cells
      world.render.virtualGeometry = { raster: 'direct', debug, scans: { ...romsdalenScans(), pages } }
      if (terrain) world.render.virtualGeometry.terrain = {}
      if (micro) world.render.virtualGeometry.micro = {}
      if (flow) world.render.passes.riverFlow = true
      world.bookmarks.push(...surveyViews)
      const load = performance.now()
      if (!(await engine.load(JSON.stringify(world), { bookmark: 'stones' })))
        throw Error('Failed to load scans')
      const cold = gpu.virtualGeometry
      const loadMs = performance.now() - load
      window.checkSite = async (id) => {
        if (!engine.recall(id)) throw Error('Unknown bookmark ' + id)
        const start = performance.now()
        // Ask for a still immediately after a cold seek. The PNG must
        // match a later, fully settled frame, including newly built meshes.
        let still
        if (capture) {
          const frame = world.bookmarks.find((b) => b.id === id).frame
          const bytes = await engine.capture({ frame, manual: true })
          const reader = new FileReader()
          still = await new Promise((resolve) => {
            reader.onload = () => resolve(reader.result.split(',')[1])
            reader.readAsDataURL(new Blob([bytes]))
          })
        }
        for (let i = 0; i < 180; i++) {
          engine.draw()
          await gpu.submitted()
          const stats = gpu.virtualGeometry
          if (!stats.pending && !stats.missing) {
            engine.draw()
            const photo = canvas.toDataURL().split(',')[1]
            return {
              id,
              photo,
              still,
              stats: { ...stats, flow: gpu.riverFlow },
              settledMs: performance.now() - start,
              frames: i + 1,
              calls: gpu.stats.calls,
              memory: gpu.memory,
            }
          }
          await new Promise(requestAnimationFrame)
        }
        throw Error('Unresolved page demand ' + JSON.stringify(gpu.virtualGeometry))
      }
      window.closeSite = async () => {
        await engine.dispose()
        if (gpu.virtualGeometry) throw Error('leaked stage')
      }
      return { device: gpu.device, cold, loadMs }
    },
    config,
  )
  const records = [],
    photos = {}
  for (const id of ids) {
    const { photo, still, ...row } = await page.evaluate((id) => window.checkSite(id), id)
    const buf = Buffer.from(photo, 'base64')
    const key = photos[id] ? id + '-return' : id
    if (still) {
      const captured = Buffer.from(still, 'base64')
      await writeFile(join(out, key + '-capture.png'), captured)
      row.capture = measureRGB(captured, buf)
    }
    if (photos[id]) row.repeat = measureRGB(photos[id], buf)
    photos[id] = buf
    records.push(row)
    await writeFile(join(out, key + '.png'), buf)
    console.log(
      key,
      'ms',
      Math.round(row.settledMs),
      row.stats.scans.map((s) => s.triangles + '/' + s.faces + ' (' + s.resident + ' pages)'),
      row.repeat?.mean ?? '',
    )
    await writeFile(
      join(out, 'report.json'),
      JSON.stringify(
        { width, height, config, ...status, records, errors, requests: Object.fromEntries(requests) },
        null,
        2,
      ),
    )
    assert.deepEqual(errors, [])
    assert.equal(row.stats.failed, 0)
    if (config.flow) {
      const f = row.stats.flow
      assert.ok(
        f.cells > 10000 && f.scanCells > 0 && f.rockCells > 0 && f.residual < 0.00001,
        JSON.stringify(f),
      )
    }
    if (config.micro) {
      const m = row.stats.micro
      assert.ok(m.rocks <= 5 && m.rocks === m.levels.reduce((a, b) => a + b, 0))
      assert.equal(m.limit, 512000)
      assert.ok(m.triangles <= m.limit && m.triangles >= m.source)
      assert.ok(m.cached <= 6 && m.pending === 0)
      if (id === 'stones' || id === 'outcrop') assert.ok(m.rocks > 0 && m.triangles > m.source)
    }
    if (config.terrain) {
      const t = row.stats.terrain
      assert.ok(t.outer > 0 && t.pages > t.outer && t.pending === 0)
      assert.ok(t.triangles > 0 && t.triangles <= t.sourceFaces && t.resident <= t.slots)
    }
    if (config.capture)
      assert.ok(
        row.capture.mean < 0.01 && row.capture.p99 <= 1,
        'Still differs ' + JSON.stringify(row.capture),
      )
    assert.equal(
      row.stats.scans.reduce((s, r) => s + r.faces, 0),
      2829072,
    )
    for (const asset of row.stats.scans) {
      assert.ok(asset.resident <= pages)
      assert.ok(asset.triangles >= 0 && asset.triangles <= asset.faces)
      assert.ok(asset.bytes <= (pages + 8) * 18936)
    }
    if (row.repeat) assert.ok(row.repeat.mean < 0.5 && row.repeat.p99 < 4, 'Repeat scan differs')
  }
  if (cycling) {
    // Initial visits populate the LRU and compile shaders. Subsequent
    // circuits must not retain bindings for removed micro meshes.
    for (const id of circuit) {
      const visits = records.filter((r) => r.id === id).slice(1)
      const warm = visits[0].memory
      for (const { memory } of visits.slice(1)) {
        assert.ok(memory.uniformBuffers <= warm.uniformBuffers + 4, 'Unreleased uniforms at ' + id)
        assert.ok(memory.geometries <= warm.geometries + 1, 'Unreleased geometry at ' + id)
        assert.ok(memory.textures <= warm.textures + 1, 'Unreleased morph textures at ' + id)
      }
    }
    if (config.micro) assert.ok(records.at(-1).stats.micro.evictions > 0)
  }
  await page.evaluate(() => window.closeSite())
  await page.close()
  assert.deepEqual(errors, [])
  if (process.env.NATIVE_GPU === '1') assert.ok(!status.device.software)
  assert.equal(status.device.api, gl ? 'WebGL 2' : 'WebGPU')
  for (const key of ['coastal_cliff_04.avg', 'coast_land_rocks_02.avg']) {
    const statuses = requests.get(key)
    assert.ok(statuses?.length >= 3 && statuses.every((code) => code === 206))
  }
  if (!gl && pages > 0) {
    for (const i of [0, 1]) {
      const samples = records.map((r) => r.stats.scans[i].triangles)
      assert.ok(Math.max(...samples) > 0)
      if (ids.includes('valley') && ids.includes('outcrop') && pages >= 512)
        assert.ok(Math.max(...samples) > Math.min(...samples))
    }
  }
})
