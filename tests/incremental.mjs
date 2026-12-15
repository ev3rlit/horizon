import { browserTest } from './browser.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const out = process.env.OUT ?? 'artifacts/incremental'
await mkdir(out, { recursive: true })
await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width: 720, height: 300 } })
  const errors = []
  const workers = new Set()
  page.on('worker', (worker) => {
    workers.add(worker)
    worker.on('close', () => workers.delete(worker))
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(m.text()))
      errors.push(m.text().slice(0, 300))
  })
  await page.goto(url + '/tests/bench.html')
  const result = await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/src/engine/runtime.ts')
    const { generate } = await import('/src/host/worker.ts')
    const { catalog } = await import('/src/host/catalog.ts')
    const canvas = document.querySelector('canvas')
    const renderer = await ThreeRenderer.create(canvas, gl)
    renderer.resize(innerWidth, innerHeight)
    let prepared = 0
    const prepare = renderer.prepare.bind(renderer)
    renderer.prepare = (w, data) => {
      prepared++
      return prepare(w, data)
    }
    const tasks = []
    const send = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (job, ...rest) {
      if (job.changes)
        tasks.push(
          Object.keys(job.changes)
            .filter((k) => job.changes[k])
            .sort(),
        )
      return send.call(this, job, ...rest)
    }
    let changed = []
    const engine = new Runtime(renderer, async (world, signal, previous) => {
      const next = await generate(world, signal, previous)
      changed = Object.keys(next)
        .filter((k) => next[k] !== previous?.data[k])
        .sort()
      return next
    })
    const samples = []
    const hash = async () => {
      engine.draw()
      const blob = await new Promise((resolve) => canvas.toBlob(resolve))
      const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
      return [...new Uint8Array(digest)].map((i) => i.toString(16).padStart(2, '0')).join('')
    }
    const trial = async (doc, key) => {
      const measure = async (preserve) => {
        const stage = prepared
        tasks.length = 0
        changed = []
        const start = performance.now()
        await engine.load(JSON.stringify(doc), preserve)
        const ms = performance.now() - start
        const image = await hash()
        const { textures, geometries } = renderer.stats
        return { ms, image, textures, geometries, jobs: [...tasks], changed, stages: prepared - stage }
      }
      const partial = await measure(true)
      const full = await measure(false)
      samples.push({ key, partial, full })
      return { image: full.image, textures: full.textures, geometries: full.geometries }
    }
    const city = JSON.parse(catalog['01-boreal.json'])
    await engine.load(JSON.stringify(city))
    await hash()
    const picks = []
    for (const x of [-0.83, -0.65, -0.54, -0.48, -0.38, -0.32, -0.29, -0.25, -0.2, 0.28, 0.33]) {
      const id = engine.pick(x, 0)
      if (id) picks.push(id)
    }
    for (let i = 0; i < 4; i++) {
      city.architecture.features[0].pylon += 23
      city.architecture.features[1].radius -= 30
      await trial(city, 'sections')
    }
    city.terrain.relief += 200
    await trial(city, 'terrain')
    // The next seed leaves no supported ledges in Boreal. Return in
    // the same stage so any released cliff charts must upload again.
    const signature = async () => {
      const image = await hash()
      const { textures, geometries } = renderer.stats
      return { image, textures, geometries }
    }
    const active = await signature()
    const stage = prepared
    await engine.load(JSON.stringify({ ...city, seed: city.seed + 1 }), true)
    const empty = await signature()
    await engine.load(JSON.stringify(city), true)
    const restored = await signature()
    const stages = prepared - stage
    city.seed += 1
    const rebuilt = await trial(city, 'noise,sections,terrain')
    const shelves = { active, empty, restored, stages, rebuilt }
    city.render.exposure = 1.1
    await trial(city, '')
    const valley = JSON.parse(catalog['00-rime.json'])
    await engine.load(JSON.stringify(valley))
    await hash()
    valley.rocks[0].count = 720
    await trial(valley, 'rocks')
    valley.render.terrainCells = 192
    await trial(valley, 'rocks,terrain')
    valley.seed += 1
    await trial(valley, 'noise,rocks,terrain')
    const before = await hash()
    const invalid = structuredClone(valley)
    invalid.architecture.features = [
      {
        ...city.architecture.features[0],
        path: [
          [0, 0, 0],
          [0, 0, 0],
        ],
      },
    ]
    let failure
    try {
      await engine.load(JSON.stringify(invalid), true)
    } catch (e) {
      failure = e.message
    }
    const kept = (await hash()) === before
    const delayed = engine.load(JSON.stringify({ ...valley, seed: 59 }), true)
    const newer = engine.load(JSON.stringify({ ...valley, name: 'latest' }), true)
    const [cancelled, loaded] = await Promise.all([delayed, newer])
    const name = engine.world.name
    const high = JSON.parse(catalog['03-krossa.json'])
    high.render.terrainCells = 160
    high.rocks.forEach((f) => {
      f.count = 198
    })
    high.meadows.forEach((f) => {
      f.count = 220
    })
    await engine.load(JSON.stringify(high))
    await hash()
    high.terrain.cover = 0.4
    high.terrain.wetness = 0.9
    await trial(high, '')
    high.water.sediment.density = 1.23
    high.water.current = { heading: 140, speed: 3.2 }
    high.water.ripples = 0.05
    await trial(high, '')
    high.meadows[0].height += 0.1
    await trial(high, 'plants')
    high.rocks[1].count *= 2
    await trial(high, 'rocks')
    high.terrain.elevation.channelDepth += 1
    await trial(high, 'plants,rocks,terrain')
    const intact = await hash()
    high.terrain.elevation.id = 'not-installed'
    let rejected = false
    try {
      await engine.load(JSON.stringify(high), true)
    } catch (e) {
      rejected = e.message.includes('not-installed')
    }
    const terrainKept = rejected && (await hash()) === intact
    const volcanic = JSON.parse(catalog['05-landmannalaugar.json'])
    volcanic.render.terrainCells = 160
    for (const field of volcanic.rocks) field.count = 54
    await engine.load(JSON.stringify(volcanic))
    await hash()
    volcanic.terrain.snowDrift = 0.67
    volcanic.terrain.snowLine += 37
    volcanic.environment.mist = { height: 342, radius: 114, density: 2.1 }
    Object.assign(volcanic.terrain.strata, { dip: -32, period: 161, heading: 144, strength: 0.56 })
    await trial(volcanic, '')
    volcanic.terrain.elevation.ridgeDetail = 0.93
    await trial(volcanic, 'rocks,terrain')
    engine.dispose()
    return {
      device: renderer.device,
      samples,
      shelves,
      picks,
      failure,
      kept,
      terrainKept,
      cancelled,
      loaded,
      name,
    }
  }, process.env.GL === '1')
  await writeFile(out + '/samples.json', JSON.stringify(result, null, 2) + '\n')
  console.log(result.device.api, result.device.name, result.picks)
  console.table(
    result.samples.map(({ key, partial, full }) => ({
      key,
      edit: partial.ms.toFixed(2),
      rebuild: full.ms.toFixed(2),
      equal: partial.image === full.image,
      geometry: partial.geometries,
      textures: partial.textures,
    })),
  )
  assert.deepEqual(errors, [])
  for (const { key, partial, full } of result.samples) {
    assert.equal(partial.stages, 0)
    assert.equal(full.stages, 1)
    assert.deepEqual(partial.changed, key ? key.split(',') : [])
    assert.deepEqual(partial.jobs, key && key !== 'sections' ? [key.split(',')] : [])
    assert.equal(partial.textures, full.textures)
    assert.equal(partial.geometries, full.geometries)
    assert.equal(partial.image, full.image, 'Partial update drift: ' + key)
  }
  assert.equal(result.shelves.stages, 0)
  assert.notEqual(result.shelves.empty.image, result.shelves.active.image)
  assert.deepEqual(result.shelves.restored, result.shelves.active)
  assert.deepEqual(result.shelves.empty, result.shelves.rebuilt)
  assert.ok(result.terrainKept)
  assert.ok(result.picks.length)
  assert.ok(result.failure?.includes('path') && result.kept)
  assert.ok(!result.cancelled && result.loaded)
  assert.equal(result.name, 'latest')
  assert.equal(workers.size, 0)
})
