// Use the production renderer. Separate wall-clock playback, one frame
// per fence, GPU queries, page heap snapshots, and image readback.
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { revisit } from './alpine-recall.mjs'
import { onLandscape } from './landscape-host.mjs'
import { positive, digest, timed } from './landscape-metrics.mjs'
import { sites, layers, switches, alpineCase, sequence } from './alpine-cases.mjs'

const short = process.argv.includes('--quick')
const settings = {
  gl: process.env.GL === '1',
  width: positive('WIDTH', 1920, 480, 8192),
  height: positive('HEIGHT', 800, 200, 8192),
  warmup: positive('WARMUP', short ? 4 : 18, 1),
  route: positive('FRAMES', short ? 17 : 181, 4, 721),
  frames: positive('LAYER_FRAMES', short ? 8 : 48, 4, 240),
  queries: positive('QUERIES', short ? 3 : 20, 0, 240),
  sweeps: positive('SWEEPS', short ? 1 : 2, 1, 8),
  seconds: positive('PLAY_SECONDS', short ? 2 : 30, 1, 30),
  stress: positive('STRESS', short ? 12 : 241, 8),
  idle: positive('IDLE', short ? 20 : 1260, 4, 30000),
  quick: short,
}
const out =
  process.env.OUT ??
  (settings.gl ? 'artifacts/alpine-gl' : short ? 'artifacts/alpine-quick' : 'artifacts/alpine')
await mkdir(out, { recursive: true })
const sources = {}
const files = [
  'package-lock.json',
  'examples/studio/tests/alpine.mjs',
  'examples/studio/tests/alpine-cases.mjs',
  'examples/studio/tests/alpine-recall.mjs',
  'examples/studio/tests/landscape-host.mjs',
  'examples/studio/tests/landscape-runtime.mjs',
  'examples/studio/tests/landscape-metrics.mjs',
  'tests/browser.mjs',
  'src/host/worker.ts',
  'src/host/generator.worker.ts',
]
for (const path of [
  'src/three',
  'packages/scene/src',
  'packages/engine/src',
  'examples/studio/assets/alpine',
  'examples/studio/assets/tundra',
  'examples/studio/worlds/relief',
  'examples/studio/worlds/relief/surround',
]) {
  for (const file of await readdir(path, { withFileTypes: true })) {
    if (file.isFile() && !file.name.startsWith('.')) files.push(join(path, file.name))
  }
}
for (const f of files.toSorted()) sources[f] = digest(await readFile(f))
const raw = {
  recordColumns: ['intervalMs', 'cpuMs', 'triangles', 'calls'],
  route: sequence(0, 720, settings.route),
  frames: sequence(0, 143, settings.frames),
  queries: sequence(0, 143, settings.queries),
  worlds: {},
}
await onLandscape(settings, async ({ page, system, device, load, heap, errors }) => {
  const report = { system, device, settings, sources, worlds: {} }
  const measure = (options) => page.evaluate((opts) => go.measure(opts), options)
  const query = (keys) =>
    device.timestamp && keys.length ? page.evaluate((k) => go.query(k, true), keys) : []
  const queue = async (frames, warmup = settings.warmup) => measure({ mode: 'queue', frames, warmup })
  const persist = async () => {
    const bytes = gzipSync(JSON.stringify(raw), { level: 9 })
    report.samplesSha256 = digest(bytes)
    await writeFile(join(out, 'samples.json.gz'), bytes)
    await writeFile(join(out, 'results.json'), JSON.stringify(report, null, 2) + '\n')
  }
  for (const id of sites) {
    const source = await readFile('examples/studio/worlds/' + id + '.json')
    const world = JSON.parse(source)
    assert.equal(world.render.resolution, 1)
    const marks = world.bookmarks.map((m) => m.id)
    const entry = (report.worlds[id] = {
      sha256: digest(source),
      heap: { before: await heap() },
      stress: {},
      layers: {},
    })
    const data = (raw.worlds[id] = { stress: {}, runs: [] })
    entry.firstLoad = await load(world)
    entry.heap.loaded = await heap()
    console.log(
      id,
      'initial ms',
      Math.round(entry.firstLoad.ms),
      'worker',
      Math.round(entry.firstLoad.workerMs),
    )
    data.recall = { keys: [...marks, ...marks] }
    data.recall.sample = await queue(data.recall.keys, 0)
    entry.recall = marks.map((name, i) => ({
      name,
      first: data.recall.sample.records[i][0],
      again: data.recall.sample.records[i + marks.length][0],
    }))
    // Let every part of the route appear before timing steady playback.
    data.rail = {
      sample: await queue(raw.route),
      query: await query(sequence(0, 720, settings.queries)),
    }
    entry.rail = timed([data.rail])
    data.play = { sample: await page.evaluate((seconds) => go.playback(seconds), settings.seconds) }
    assert.ok(data.play.sample.clock >= settings.seconds - 1e-5)
    entry.playback = timed([data.play], true)
    console.log(
      id,
      'rAF fps',
      entry.playback.fps,
      'p50 / p95 / p99',
      ...['p50', 'p95', 'p99'].map((k) => entry.playback.interval[k]),
    )
    // Ground tracking, a low tilt, a full turn, first/repeated cuts and
    // sustained wind. No pixel reads or timestamp probes during these draws.
    for (const path of ['walk', 'low', 'spin', 'visits', 'idle']) {
      const count =
        path === 'visits'
          ? marks.length * (short ? 2 : 5)
          : path === 'idle'
            ? settings.idle
            : settings.stress
      const run = (data.stress[path] = {
        sample: await measure({
          path,
          count,
          warmup: path === 'visits' ? 0 : settings.warmup,
          mode: 'queue',
        }),
      })
      entry.stress[path] = timed([run])
      const { p50, p95, p99 } = entry.stress[path].interval
      console.log(' ', path, count, 'p50 / p95 / p99', p50, p95, p99)
    }
    entry.heap.visited = await heap()
    await persist()
    // A forward and reverse sweep balance the mean trial position. All
    // variants share the exact frame list and survey. Rebuild costs are
    // recorded separately. Only the visible result changes between stages.
    const modes = settings.gl
      ? ['hybrid', 'trace', 'shell', 'surface']
      : [...layers, ...switches, ...(world.water ? ['fullSky', 'noReflection'] : [])]
    // The walking route rarely resolves the millimetre grid. Pan across
    // one fixed low camera separately so that its true cost stays visible.
    const cushion = world.bookmarks.find((b) => b.id === 'cushion')
    const closeModes = new Set([...layers, 'straight', 'coarse'])
    if (cushion) {
      entry.macro = {}
      data.close = sequence(0, 47, settings.frames).map((frame) => {
        const { eye, target, fov } = cushion
        const dx = 0.26 * (frame / 47 - 0.5)
        return {
          frame,
          pose: {
            eye: [eye[0] + dx, eye[1], eye[2]],
            target: [target[0] + dx, target[1], target[2]],
            fov,
          },
        }
      })
      data.macro = []
    }
    for (let i = 0; i < settings.sweeps; i++)
      for (const mode of i % 2 ? modes.toReversed() : modes) {
        const candidate = alpineCase(world, mode)
        const change = await load(candidate, true)
        assert.ok(change.shared, 'landscape changed while comparing ' + mode)
        const sample = await queue(raw.frames)
        const stamps = await query(raw.queries)
        const run = { mode, change, sample, query: stamps }
        data.runs.push(run)
        if (cushion && closeModes.has(mode)) {
          const sample = await queue(data.close)
          const stamps = await query(data.close.slice(0, settings.queries))
          data.macro.push({ mode, sample, query: stamps })
        }
        const line = timed([run])
        console.log(
          ' ',
          i + 1,
          mode,
          line.interval.p50,
          line.interval.p95,
          'cpu',
          line.cpu.p50,
          'gpu',
          line.gpu?.p50,
          'tri',
          line.triangles.p50,
        )
        assert.deepEqual(errors, [])
      }
    for (const mode of modes) entry.layers[mode] = timed(data.runs.filter((r) => r.mode === mode))
    if (cushion)
      for (const mode of modes)
        if (closeModes.has(mode)) entry.macro[mode] = timed(data.macro.filter((r) => r.mode === mode))
    entry.reload = await load(world)
    entry.heap.reloaded = await heap()
    // Static viewpoint and time isolate work that can actually be reused.
    const held = Array(settings.frames).fill(marks[0])
    data.held = { sample: await queue(held), query: await query(held.slice(0, settings.queries)) }
    entry.held = timed([data.held])
    const cache = await revisit(world, load, heap, queue, short ? 2 : 6)
    entry.cache = cache.result
    data.cache = { keys: cache.keys, laps: cache.laps, runs: cache.runs }
    entry.heap.finished = await heap()
    console.log(id, 'revisit CPU', entry.cache.noCache.cpu.p50, entry.cache.hybrid.cpu.p50)
    assert.deepEqual(errors, [])
    await persist()
  }
})
