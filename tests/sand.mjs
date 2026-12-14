// Compare identical lenses and lighting. All PNGs are genuine renderer
// output; only the transport settings, and the original Namib focus, differ.
import assert from 'node:assert/strict'
import { fingerprint, sha } from '../scripts/sequence/store.mjs'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import {
  decodeElevation,
  heightSampler,
  parseWorld,
  plumeStride,
  surveyCamera,
  terrainMesh,
  terrainProbe,
} from 'astra-engine/core'
import { browserTest } from './browser.mjs'
import { compare, measureRGB } from './pixels.mjs'

const gl = process.env.GL === '1'
const out = process.env.OUT ?? 'artifacts/sand-' + (gl ? 'webgl2' : 'webgpu')
await mkdir(out, { recursive: true })
const width = Number(process.env.WIDTH ?? 1440),
  height = Math.round(width / 2.4)
const count = Number(process.env.FRAMES ?? 32),
  warmup = 8
assert.ok(Number.isInteger(count) && count >= 4 && width >= 720 && width <= 3840)
const round = (v) => Math.round(v * 1e6) / 1e6
function stats(samples) {
  const q = samples.filter(Number.isFinite).sort((a, b) => a - b)
  if (!q.length) return null
  const at = (k) => round(q[Math.floor((q.length - 1) * k)])
  return { n: q.length, p50: at(0.5), p95: at(0.95), max: at(1) }
}
function inspect(png) {
  const { data, width, height } = PNG.sync.read(png)
  const n = width * height
  let black = 0,
    white = 0,
    contrast = 0,
    darkEdges = 0,
    ych = 0
  for (let y = 0; y < height; y++) {
    let last = 0
    for (let x = 0; x < width; x++) {
      const i = (x + y * width) * 4
      const value = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722
      if (value < 5) black++
      if (value > 250) white++
      if (x && Math.abs(value - last) > 20) darkEdges++
      if (x) contrast += Math.abs(value - last)
      last = value
      ych += value
    }
  }
  return {
    meanY: round(ych / n),
    blackFraction: round(black / n),
    whiteFraction: round(white / n),
    meanHorizontalStep: round(contrast / (n - height)),
    horizontalEdgeFraction: round(darkEdges / (n - height)),
  }
}
function changes(a, b) {
  const { mean, p99, max } = measureRGB(a, b)
  return { mean: round(mean), p99, max }
}
function survey(w, g) {
  const mesh = terrainMesh(w, w.render.terrainCells, g)
  const path = surveyCamera(w, mesh)
  assert.ok(!path.submerged && !path.outside && !path.noDirection)
  const info = {
    triangles: mesh.indices.length / 3,
    vertices: mesh.positions.length / 3,
    crestSources: (mesh.crests?.length ?? 0) / plumeStride,
    frames: path.frames,
    minimumClearanceM: round(path.minimum.meters),
  }
  if (mesh.sandBudget) {
    const { deposited, removed, offsets } = mesh.sandBudget
    info.sand = {
      depositedM3: round(deposited),
      removedM3: round(removed),
      netM3: round(deposited - removed),
      raisedOver1cm: offsets.filter((x) => x > 0.01).length,
      loweredOver1cm: offsets.filter((x) => x < -0.01).length,
    }
  }
  if (w.terrain.profile === 'desert') {
    const sample = heightSampler(w, g),
      error = [],
      span = []
    for (let i = -20; i <= 20; i++)
      for (let j = -20; j <= 20; j++) {
        const x = -1101 + i * 0.5,
          z = -322 + j * 0.5
        const p = terrainProbe(mesh, x, z)
        error.push(Math.abs(p.bed - sample(x, z, 0.05)))
        span.push(p.span)
      }
    info.crest = { errorM: stats(error), spanM: stats(span) }
  }
  return info
}

await browserTest(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (
      m.type() === 'error' ||
      /GPUValidationError|GL_INVALID|shader error|INVALID_OPERATION/i.test(m.text())
    )
      errors.push(m.text().slice(0, 600))
  })
  await page.goto(url + '/tests/bench.html')
  const device = await page.evaluate(async (gl) => {
    const { ThreeRenderer } = await import('/src/three/renderer.ts')
    const { Runtime } = await import('/src/engine/index.ts')
    const { generate } = await import('/src/host/worker.ts')
    const canvas = document.querySelector('canvas')
    const renderer = await ThreeRenderer.create(canvas, gl)
    renderer.resize(innerWidth, innerHeight)
    const runtime = new Runtime(renderer, generate)
    Object.assign(window, { renderer, runtime, canvas })
    const { api, name, software, fallback, samples, reversedDepth, timestamp } = renderer.device
    return { api, name, software, fallback, samples, reversedDepth, timestamp }
  }, gl)
  assert.equal(device.api, gl ? 'WebGL 2' : 'WebGPU')
  if (process.env.NATIVE_GPU === '1') assert.ok(!device.software && !device.fallback)
  const report = {
    engine: await fingerprint(),
    device,
    chromium: browser.version(),
    width,
    height,
    count,
    warmup,
    worlds: [],
  }
  for (const [id, mark] of [
    ['08-namib', 'ripples'],
    ['07-wadi-rum', 'shelter'],
  ]) {
    const src = await readFile('worlds/' + id + '.json', 'utf8')
    const world = parseWorld(src)
    world.render.resolution = 1
    const baseline = structuredClone(world)
    const site = baseline.terrain.elevation
    // Recreate the original shader path, which predates the three
    // separately controllable light contributions and transport.
    delete baseline.environment.lighting
    delete site.dunes.transport
    delete site.dunes.bankHeight
    if (id === '08-namib') site.focus = [-1000, -430]
    const g = await decodeElevation(site.id, await readFile('worlds/relief/' + site.id + '.r16.gz'))
    const row = { id, mark, sha256: sha(src), captures: {} }
    const shot = async (key, { bookmark = mark, mode = false, wind, sand = {}, frame } = {}) => {
      const sampled = await page.evaluate(
        ({ bookmark, mode, wind, sand, frame, source }) => {
          const w = JSON.parse(source)
          if (wind != null) w.environment.wind = wind
          if (w.terrain.elevation.dunes.transport)
            Object.assign(w.terrain.elevation.dunes.transport, sand)
          if (!runtime.update(JSON.stringify(w))) throw Error('Uniform edit triggered regeneration')
          renderer.sandInspection = mode
          if (!runtime.recall(bookmark)) throw Error(bookmark)
          if (frame != null) runtime.clock.seek(frame / 24)
          runtime.draw()
          return { png: canvas.toDataURL().split(',')[1], stats: renderer.stats }
        },
        { bookmark, mode, wind, sand, frame, source: JSON.stringify(current) },
      )
      const bytes = Buffer.from(sampled.png, 'base64')
      row.captures[key] = sha(bytes)
      await writeFile(join(out, id + '-' + key + '.png'), bytes)
      return { bytes, ...sampled.stats }
    }
    let current
    const stills = []
    for (const [label, w] of [
      ['before', baseline],
      ['after', world],
    ]) {
      current = w
      const geometry = survey(w, g)
      const result = await page.evaluate(
        async ({ world, mark, count, warmup }) => {
          renderer.sandInspection = false
          const t = performance.now()
          await runtime.load(JSON.stringify(world), { bookmark: mark })
          await renderer.submitted()
          const firstMs = performance.now() - t
          const start = world.bookmarks.find((m) => m.id === mark).frame
          const complete = [],
            gpu = [],
            submit = []
          // Fixed lens, moving simulation time. Fence every frame. GPU
          // timestamp queries run separately to avoid contaminating wall time.
          for (let i = -warmup; i < count; i++) {
            runtime.clock.seek((start + i) / 24)
            const begin = performance.now()
            runtime.draw()
            await renderer.submitted()
            if (i >= 0) {
              complete.push(performance.now() - begin)
              submit.push(renderer.stats.submitMs)
            }
          }
          if (renderer.timer.supported)
            for (let i = 0; i < count; i++) {
              runtime.clock.seek((start + i) / 24)
              gpu.push(await renderer.timer.sample(() => runtime.draw()))
            }
          const { calls, triangles, textures, geometries } = renderer.stats
          return { firstMs, complete, gpu, submit, calls, triangles, textures, geometries }
        },
        { world: w, mark, count, warmup },
      )
      const { firstMs, complete, gpu, submit, ...resources } = result
      const { bytes } = await shot(label)
      const image = inspect(bytes)
      assert.ok(
        image.blackFraction < 0.25 && image.whiteFraction < 0.15 && image.meanHorizontalStep > 0.35,
        JSON.stringify(image),
      )
      assert.ok(
        resources.calls <= 300 &&
          resources.triangles <= 750000 &&
          resources.textures <= 60 &&
          resources.geometries <= 300,
        JSON.stringify(resources),
      )
      row[label] = {
        geometry,
        image,
        resources,
        firstMs: round(firstMs),
        submittedMs: stats(submit),
        completedMs: stats(complete),
        gpuMs: stats(gpu),
      }
      stills.push(bytes)
    }
    const [, beauty] = stills
    const calm = await shot('calm', { wind: 3 })
    const gust = await shot('gust', { wind: 11 })
    const next = await shot('next', {
      wind: 11,
      frame: world.bookmarks.find((m) => m.id === mark).frame + 1,
    })
    const reverse = await shot('reverse', { wind: -11 })
    const still = await shot('no-saltation', { wind: 11, sand: { saltation: 0 } })
    const plain = await shot('no-ripples', { sand: { rippleStrength: 0 } })
    const diagnostic = await shot('wind', { mode: 'wind' })
    assert.equal(gust.calls, calm.calls + 1)
    assert.equal(gust.calls, still.calls + 1)
    assert.equal(gust.triangles - still.triangles, 2 * row.after.geometry.crestSources)
    const exported = await page.evaluate(async () => {
      const frame = Math.round(runtime.clock.time * 24)
      const bytes = await runtime.capture({ frame, manual: true })
      if (renderer.sandInspection !== 'wind') throw Error('Preview was not restored')
      return await new Promise((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.readAsDataURL(new Blob([bytes]))
      })
    })
    const repeat = await shot('repeat')
    row.deltas = {
      baseline: changes(...stills),
      saltation: changes(gust.bytes, still.bytes),
      nextFrame: changes(gust.bytes, next.bytes),
      reverse: changes(gust.bytes, reverse.bytes),
      ripples: changes(beauty, plain.bytes),
      diagnostic: changes(beauty, diagnostic.bytes),
      export: changes(beauty, Buffer.from(exported, 'base64')),
      repeat: changes(beauty, repeat.bytes),
    }
    compare(beauty, Buffer.from(exported, 'base64'))
    compare(beauty, repeat.bytes)
    assert.ok(
      row.deltas.saltation.max >= 2 &&
        row.deltas.ripples.max >= 3 &&
        row.deltas.diagnostic.mean > 10 &&
        row.deltas.reverse.mean > 0 &&
        row.deltas.nextFrame.mean > 0 &&
        row.deltas.nextFrame.mean < 4,
      JSON.stringify(row.deltas),
    )
    if (id === '07-wadi-rum') {
      const aerial = await shot('overview', { bookmark: 'transport' })
      const bed = await shot('bed', { bookmark: 'transport', mode: 'bed' })
      row.deltas.bed = changes(aerial.bytes, bed.bytes)
      assert.ok(row.deltas.bed.mean > 10)
    } else {
      for (const bookmark of ['divide', 'grains', 'sea', 'clay']) await shot(bookmark, { bookmark })
      const dry = await shot('pan-calm', { bookmark: 'clay', wind: 0 })
      const storm = await shot('pan-gust', { bookmark: 'clay', wind: 12 })
      assert.equal(dry.calls, storm.calls, 'off-site crest draw should be culled')
    }
    assert.deepEqual(errors, [])
    report.worlds.push(row)
    console.log(id, device.api, row.after.resources, row.after.completedMs, row.deltas)
  }
  await page.evaluate(() => runtime.dispose())
  await page.close()
  assert.deepEqual(errors, [])
  await writeFile(join(out, 'results.json'), JSON.stringify(report, null, 2) + '\n')
})
