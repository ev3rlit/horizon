import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { onLandscape } from './landscape-host.mjs'
import { positive, round } from './landscape-metrics.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'

const gl = process.env.GL === '1'
const width = positive('WIDTH', 960),
  height = positive('HEIGHT', 400)
const out = process.env.OUT ?? 'artifacts/weather-cache'
const world = JSON.parse(await readFile('examples/studio/worlds/08-romsdalen.json'))
const wide = { frame: 701, pose: { eye: [-3900, 390, 4200], target: [3000, 300, 2010], fov: 104 } }
const views = [0, 365, 720, 'stones', 'trail', 'wall', wide]
const thin = { height: 45, radius: 15, density: 3 }
const referenceSamples = 256
// Keep the shipped scalar integrator and change only its quadrature for
// the independent, dense reference. A new stage is built for each mode.
const fixture = {
  name: 'mist-quadrature',
  enforce: 'pre',
  transform(src, id) {
    if (!id.endsWith('/src/three/weather.ts')) return
    const count = 'const count = 18'
    assert.equal(src.split(count).length, 2)
    return src.replace(count, 'const count = window.referenceSamples || 18')
  },
}

await mkdir(out, { recursive: true })
await onLandscape(
  { width, height, gl },
  async ({ page, system, device, load, errors }) => {
    assert.equal(device.api, gl ? 'WebGL 2' : 'WebGPU')
    const report = { system, device, width, height, referenceSamples, checks: {}, passes: [] }
    const capture = async (key) =>
      Buffer.from(await page.evaluate((k) => go.snapshot(k).image, key), 'base64')
    const set = async (doc, reuse = true) => {
      const info = await load(doc, reuse)
      if (reuse) assert.ok(info.shared, 'regenerated terrain during weather edit')
      return info
    }
    const runs = {}
    for (const mode of gl ? ['scalar', 'cached'] : ['scalar', 'cached', 'dense']) {
      const doc = structuredClone(world)
      if (mode !== 'cached') doc.render.passes.weatherCache = false
      await page.evaluate(
        (n) => {
          window.referenceSamples = n
        },
        mode === 'dense' ? referenceSamples : 0,
      )
      await set(doc, mode !== 'scalar')
      const shots = (runs[mode] = {})
      for (const key of views) {
        const label = key === wide ? 'wide' : key
        shots[label] = await capture(key)
        if (mode === 'cached') compare(shots[label], await capture(key), 0.05, 1)
      }
      compare(shots[0], await capture(0), 0.05, 1)

      if (mode === 'cached') {
        // Same pose with a different wind phase, lens changes, a jump to a
        // different origin cell, and replay of an already displayed frame.
        const { eye, target, fov } = world.camera[0]
        const windy = { frame: 120, pose: { eye, target, fov } }
        const zoom = { frame: 120, pose: { eye, target, fov: fov + 5 } }
        if (!gl && device.timestamp) {
          const keys = [0, windy, windy, zoom, zoom, wide, 0, 0]
          const queries = await page.evaluate((keys) => go.query(keys, true), keys)
          const names = ['Valley mist', 'sky', 'reflection-sky']
          report.passes = queries.map((q) => q.labels.filter((name) => names.includes(name)).sort())
          for (const [i, passes] of report.passes.entries()) {
            const miss = [1, 3, 5, 6].includes(i)
            assert.deepEqual(passes, miss ? names.toSorted() : [], 'GPU passes for draw ' + i)
          }
        }
        // A capture-sized raster is a distinct sky even with the same lens.
        const reduced = structuredClone(doc)
        reduced.render.resolution = 0.5
        const info = await page.evaluate((s) => go.load(s, true), JSON.stringify(reduced))
        assert.ok(info.width < width && info.height < height)
        await capture(0)
        await set(doc)
        compare(shots[0], await capture(0), 0.05, 1)
      }
      for (const [label, edits] of Object.entries({
        sunlight: { azimuth: 135 },
        clouds: { clouds: 0.4 },
        deck: { cloudBase: 810 },
        altitude: { mist: { ...world.environment.mist, height: 95 } },
        density: { mist: { ...world.environment.mist, density: 2 } },
        clear: { clouds: 0, mist: { ...world.environment.mist, density: 0 } },
        thin: { mist: thin },
      })) {
        await set({ ...doc, environment: { ...doc.environment, ...edits } })
        shots[label] = await capture(0)
        assert.ok(measureRGB(shots[0], shots[label]).mean > 0.5, 'unchanged ' + label)
        // Reset the same stage so each edit tests just its own cache key.
        await set(doc)
        compare(shots[0], await capture(0), 0.05, 1)
      }
      assert.deepEqual(errors, [])
    }
    for (const [label, cached] of Object.entries(runs.cached)) {
      const ref = gl ? runs.scalar[label] : runs.dense[label]
      const before = measureRGB(ref, runs.scalar[label])
      const after = measureRGB(ref, cached)
      report.checks[label] = { before, after }
      console.log(
        label,
        'RGB mean',
        round(before.mean),
        '→',
        round(after.mean),
        'p99',
        before.p99,
        '→',
        after.p99,
      )
    }
    await writeFile(join(out, gl ? 'webgl.json' : 'webgpu.json'), JSON.stringify(report, null, 2) + '\n')
    for (const [label, { before, after }] of Object.entries(report.checks)) {
      assert.ok(
        after.sigma > 12 && after.mean <= 0.25 && after.p99 <= 3,
        label + ' ' + JSON.stringify(after),
      )
      if (!gl && ['0', '365', '720', 'thin'].includes(label))
        assert.ok(after.mean < before.mean * 0.6, 'failed to improve dense reference error for ' + label)
    }
  },
  [fixture],
)
