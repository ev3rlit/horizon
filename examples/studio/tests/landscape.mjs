// Native comparison. Keep first-load, pixel readback, timer queries,
// display-paced frames and single-submission completion in separate samples.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { positive, digest, round, summary, describe } from './landscape-metrics.mjs'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { compare, measureRGB } from '../../../tests/pixels.mjs'
import { onLandscape, worlds } from './landscape-host.mjs'

const env = process.env
const out = env.OUT ?? 'artifacts/landscape'
const settings = {
  width: positive('WIDTH', 1920, 320, 8192),
  height: positive('HEIGHT', 800, 160, 8192),
  gl: env.GL === '1',
  frames: positive('FRAMES', 181, 4, 721),
  warmup: positive('WARMUP', 24, 2),
  rounds: positive('ROUNDS', 2, 1, 10),
  queries: positive('QUERIES', 24, 0, 721),
  seconds: positive('PLAY_SECONDS', 30, 1, 30),
  stress: positive('STRESS', 240, 8),
  idle: positive('IDLE', 1200, 4, 30000),
}
const path = (n) => Array.from({ length: n }, (_, i) => Math.round((720 * i) / Math.max(1, n - 1)))
const frames = path(settings.frames)
const queries = path(settings.queries)
const variants = ['full', 'release', 'batches']
function variant(world, mode) {
  const copy = structuredClone(world)
  if (mode === 'release') return copy
  if (mode === 'full' || mode === 'batches') {
    copy.render.passes = {
      ...copy.render.passes,
      ...(mode === 'full' ? { mistCulling: false } : { terrainCulling: true }),
    }
    return copy
  }
  // For NEW desert content isolate authored relief on the identical survey,
  // camera and sun. For Iceland replay the last checked-in art parameters.
  const t = copy.terrain
  delete t.weathering
  if (t.profile === 'desert') {
    t.elevation.ridgeDetail = 0
    t.elevation.dunes.height = 0
    delete t.elevation.dunes.playaLevel
  } else {
    t.elevation.incision = 18
    delete t.elevation.gullyDepth
    Object.assign(t, { snowLine: 435, rock: '#393838', high: '#929245', cover: 0.305 })
    Object.assign(t.strata, { tuff: '#c29462', oxide: '#8c4840' })
    Object.assign(copy.environment, { azimuth: 218, elevation: 26, clouds: 0.93 })
    for (const field of copy.rocks) delete field.talusBias
  }
  return copy
}
function archive(name, data) {
  return writeFile(join(out, name), JSON.stringify(data, null, 2) + '\n')
}
await mkdir(out, { recursive: true })
const raw = { recordColumns: ['intervalMs', 'cpuMs', 'triangles', 'calls'], frames, queries, worlds: {} }
await onLandscape(settings, async ({ page, system, device, load, heap, errors }) => {
  const sources = {}
  for (const file of [
    'examples/studio/tests/landscape.mjs',
    'examples/studio/tests/landscape-metrics.mjs',
    'examples/studio/tests/landscape-runtime.mjs',
    'examples/studio/tests/landscape-host.mjs',
    'src/three/terrain-ranges.ts',
    'src/three/survey-position.ts',
    'src/three/diagnostics.ts',
    'src/three/contact.ts',
    'src/three/occlusion.ts',
    'src/three/shading.ts',
    'src/three/renderer.ts',
    'src/three/geometry.ts',
    'src/three/weather.ts',
    'src/three/desert.ts',
    'src/three/tundra.ts',
    'packages/engine/src/aeolian.ts',
    'packages/engine/src/terrain.ts',
    'packages/engine/src/shelter.ts',
    'packages/engine/src/surround.ts',
    'packages/engine/src/meadow.ts',
    'packages/engine/src/rocks.ts',
    'packages/engine/src/policy.ts',
    'src/host/worker.ts',
    'src/three/surface-maps.ts',
    'examples/studio/assets/desert/sand.jpg',
    'examples/studio/assets/desert/clay.jpg',
    'examples/studio/assets/tundra/stone.jpg',
    'package-lock.json',
  ])
    sources[file] = digest(await readFile(file))
  const report = { system, device, settings, sources, worlds: {} }
  const measure = (options) => page.evaluate((opts) => go.measure(opts), options)
  for (const id of worlds) {
    const bytes = await readFile('examples/studio/worlds/' + id + '.json')
    const world = JSON.parse(bytes)
    const control = variant(world, 'control')
    const keys = [0, 156, 360, 540, 720, ...world.bookmarks.map((b) => b.id)]
    const artKeys = [0, 156, 360, world.terrain.profile === 'desert' ? 'clay' : 'shelter']
    const entry = (report.worlds[id] = { sha256: digest(bytes), pixels: {}, queue: {}, stress: {} })
    const data = (raw.worlds[id] = { runs: [], stress: {} })
    const save = (name, buffer) => writeFile(join(out, id + '-' + name + '.png'), buffer)
    const capture = async (key) => {
      const { image, ...meta } = await page.evaluate((k) => go.snapshot(k), key)
      const buffer = Buffer.from(image, 'base64')
      return { buffer, meta: { ...meta, sha256: digest(buffer) } }
    }
    entry.firstLoad = await load(world)
    entry.heapAfterLoad = await heap()
    console.log(id, 'first', Math.round(entry.firstLoad.ms), 'ms', entry.firstLoad.first)
    const order = []
    // Each full block has equal counts and equal mean trial order for every
    // variant, with changing neighbours across blocks to reduce drift.
    for (let i = 0; i < settings.rounds; i++) {
      const row = variants.map((_, j) => variants[(i + j) % variants.length])
      order.push(...row, ...row.toReversed())
    }
    for (const mode of order) {
      const change = await load(variant(world, mode), true)
      assert.ok(change.shared, 'pass changes should not rebuild terrain')
      const sample = await measure({ frames, mode: 'queue', warmup: settings.warmup })
      const query =
        queries.length && device.timestamp ? await page.evaluate((list) => go.query(list), queries) : []
      data.runs.push({ mode, change, sample, query })
      const line = describe([sample], query)
      console.log(' ', mode, line.interval.p50, line.interval.p95, 'ms', line.gpu?.p50, 'GPU')
      assert.deepEqual(errors, [])
    }
    for (const mode of variants) {
      const trials = data.runs.filter((t) => t.mode === mode)
      entry.queue[mode] = describe(
        trials.map((t) => t.sample),
        trials.flatMap((t) => t.query),
      )
    }
    const reference = data.runs.find((r) => r.mode === 'full').sample.records.map((r) => r.slice(2))
    for (const run of data.runs.filter((r) => r.mode === 'release'))
      assert.deepEqual(
        run.sample.records.map((r) => r.slice(2)),
        reference,
      )
    await load(world, true)
    data.raf = await measure({ frames, mode: 'raf', warmup: settings.warmup })
    entry.raf = describe([data.raf])
    entry.raf.fps = round(
      (1000 * data.raf.records.length) / data.raf.records.reduce((a, r) => a + r[0], 0),
    )
    for (const name of ['spin', 'low', 'walk', 'visits', 'idle']) {
      const count = name === 'idle' ? settings.idle : settings.stress
      const sample = await measure({
        mode: 'raf',
        warmup: name === 'visits' ? 0 : settings.warmup,
        path: name,
        count,
      })
      data.stress[name] = sample
      entry.stress[name] = describe([sample])
      if (name === 'visits') {
        entry.visits = world.bookmarks.map(({ id }, i) => ({
          id,
          first: round(sample.records[i]?.[0] ?? 0),
          again: summary(
            sample.records
              .filter((_, j) => j > i && j % world.bookmarks.length === i)
              .map((row) => row[0]),
          ),
        }))
      }
      console.log(
        ' ',
        name,
        count,
        entry.stress[name].interval.p50,
        entry.stress[name].interval.p99,
        'ms',
      )
    }
    data.playback = await page.evaluate((seconds) => go.playback(seconds), settings.seconds)
    assert.ok(data.playback.clock >= settings.seconds - 1e-6)
    entry.playback = describe([data.playback])
    entry.playback.fps = round(
      (data.playback.records.length * 1000) / data.playback.records.reduce((s, r) => s + r[0], 0),
    )
    entry.playback.over16ms67 = data.playback.records.filter((row) => row[0] > 1000 / 60).length
    entry.heapAfterRoutes = await heap()
    const originals = new Map()
    for (const key of keys) {
      const { buffer, meta } = await capture(key)
      assert.ok(meta.clearance > 0, 'underground ' + key)
      originals.set(key, buffer)
      entry.pixels[key] = meta
      await save(key, buffer)
    }
    // 'crest' on the Iceland route intentionally bookmarks its first frame.
    const views = new Map()
    for (const {
      pose: { eye, target, fov },
      seconds,
      sha256,
    } of Object.values(entry.pixels)) {
      const key = JSON.stringify([eye, target, fov, seconds])
      if (views.has(key)) assert.equal(views.get(key), sha256)
      views.set(key, sha256)
    }
    assert.equal(new Set(views.values()).size, views.size)
    for (const name of ['spin', 'low', 'walk']) {
      const motion = await page.evaluate((name) => go.motion(name, 13), name)
      for (const i of name === 'low' ? [0] : [0, 3, 6, 9, 12]) {
        const { buffer, meta } = await capture(motion[i])
        assert.ok(meta.clearance >= 0.999)
        await save(name + '-' + i, buffer)
      }
    }
    for (const mode of ['full', 'batches', 'control']) {
      const trial = mode === 'control' ? control : variant(world, mode)
      await load(trial, true)
      for (const key of mode === 'control' ? artKeys : keys) {
        const { meta, buffer } = await capture(key)
        const prior = entry.pixels[key]
        assert.deepEqual(meta.pose, prior.pose)
        assert.equal(meta.seconds, prior.seconds)
        const diff = mode === 'full' ? compare : measureRGB
        prior[mode] = diff(originals.get(key), buffer)
        if (mode === 'full' && prior[mode].max > 1) {
          await save('deviation-' + key, buffer)
          const repeat = await capture(key)
          prior.repeat = measureRGB(buffer, repeat.buffer)
        }
        if (mode === 'control') {
          assert.ok(meta.clearance > 0, 'control under ground ' + key)
          prior.controlSha256 = digest(buffer)
          assert.ok(prior[mode].mean > 0)
          await save('control-' + key, buffer)
        }
      }
    }
    // Keep art changes distinct from the single-toggle timing comparison.
    // Rebuild both variants outside the measured loop to avoid a cache
    // advantage. ABBA balances linear drift across each pair of trials.
    entry.art = {}
    data.art = []
    for (const mode of ['control', 'release', 'release', 'control']) {
      const change = await load(mode === 'control' ? control : world)
      const sample = await measure({ frames, mode: 'queue', warmup: settings.warmup })
      const query =
        queries.length && device.timestamp ? await page.evaluate((q) => go.query(q), queries) : []
      data.art.push({ mode, change, sample, query })
    }
    for (const mode of ['control', 'release']) {
      const trials = data.art.filter((t) => t.mode === mode)
      entry.art[mode] = describe(
        trials.map((t) => t.sample),
        trials.flatMap((t) => t.query),
      )
    }
    entry.reload = await load(world)
    // A seek and a restore can be submitted in the same animation tick.
    // Stale light-space cells must be detected even if every paced view passed.
    const burst = await page.evaluate(() => [0, 720, 0].map((key) => go.snapshot(key).image))
    entry.burst = burst.map((image, i) =>
      compare(originals.get(i === 1 ? 720 : 0), Buffer.from(image, 'base64')),
    )
    for (const key of artKeys) {
      const { buffer } = await capture(key)
      entry.pixels[key].reload = compare(originals.get(key), buffer)
    }
    console.log(
      id,
      'raf',
      entry.raf.fps,
      'queue p50',
      variants.map((v) => entry.queue[v].interval.p50),
      'max error',
      Math.max(...Object.values(entry.pixels).map((v) => v.full.max)),
    )
    assert.deepEqual(errors, [])
    const packed = gzipSync(JSON.stringify(raw), { level: 9 })
    report.samplesSha256 = digest(packed)
    await writeFile(join(out, 'samples.json.gz'), packed)
    await archive('results.json', report)
  }
})
