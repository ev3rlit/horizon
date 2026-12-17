import { browserTest } from './browser.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { measureRGB } from './pixels.mjs'

const out = process.env.OUT ?? 'artifacts/next/geology'
await mkdir(out, { recursive: true })
const width = Number(process.env.WIDTH ?? 1200),
  height = Number(process.env.HEIGHT ?? 500)
const pages = Number(process.env.PAGES ?? 1024)
const cells = Number(process.env.CELLS ?? 832)
const gl = process.argv.includes('--gl'),
  debug = process.argv.includes('--clusters')
const ids = process.env.VIEWS?.split(',') ?? ['stones', 'outcrop', 'strata', 'valley', 'outcrop']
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
  await page.goto(url + '/tests/bench.html')
  if (process.argv.includes('--full')) {
    const report = await page.evaluate(async () =>
      (await import('/tests/direct-kernel.ts')).verifyScans(document.createElement('canvas')),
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
  }
  const status = await page.evaluate(async ({ gl, pages, cells, debug, terrain, micro }) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/src/engine/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const { catalog } = await import('/src/host/catalog.ts')
    const { romsdalenScans, surveyViews } = await import('/src/host/geology.ts')
    const canvas = document.querySelector('canvas')
    const gpu = await ThreeRenderer.create(canvas, gl, true)
    const engine = new Runtime(gpu, generate)
    gpu.resize(innerWidth, innerHeight)
    const world = JSON.parse(catalog['08-romsdalen.json'])
    world.render.terrainCells = cells
    world.render.virtualGeometry = { raster: 'direct', debug, scans: { ...romsdalenScans(), pages } }
    if (terrain) world.render.virtualGeometry.terrain = {}
    if (micro) world.render.virtualGeometry.micro = {}
    world.bookmarks.push(...surveyViews)
    const load = performance.now()
    if (!(await engine.load(JSON.stringify(world), { bookmark: 'stones' })))
      throw Error('Failed to load scans')
    const cold = gpu.virtualGeometry
    window.checkSite = async (id) => {
      engine.recall(id)
      const start = performance.now()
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
            stats,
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
    return { device: gpu.device, cold, loadMs: performance.now() - load }
  }, config)
  const records = [],
    photos = {}
  for (const id of ids) {
    const { photo, ...row } = await page.evaluate((id) => window.checkSite(id), id)
    const buf = Buffer.from(photo, 'base64')
    const key = photos[id] ? id + '-return' : id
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
