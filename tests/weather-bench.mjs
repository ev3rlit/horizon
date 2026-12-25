import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { onLandscape } from './landscape-host.mjs'
import { digest, positive, round, timed } from './landscape-metrics.mjs'

const width = positive('WIDTH', 1728),
  height = positive('HEIGHT', 720)
const cinematic = process.argv.includes('--cinematic')
const playback = process.argv.includes('--playback')
const out = process.env.OUT ?? 'artifacts/weather-cache'
const file = join(out, cinematic ? 'cinematic.json' : 'base.json')
const source = await readFile('examples/studio/worlds/08-romsdalen.json')
const world = JSON.parse(source)
const route = Array.from({ length: 12 }, (_, i) =>
  Array.from({ length: 6 }, (_, j) => 60 * i + 27 + j),
).flat()
const held = Array(36).fill(378)
await mkdir(out, { recursive: true })
await onLandscape({ width, height, gl: false }, async ({ page, system, device, load, errors }) => {
  assert.ok(device.compute, 'WebGPU compute required')
  if (cinematic) {
    const scans = await page.evaluate(async () => {
      const { romsdalenScans } = await import('/examples/studio/host/geology.ts')
      return romsdalenScans()
    })
    world.render.virtualGeometry = { raster: 'direct', scans, terrain: {}, micro: {} }
    world.render.passes.riverFlow = true
  }
  const runs = []
  const report = {
    system,
    device,
    width,
    height,
    worldSha256: digest(source),
    render: world.render,
    runs,
  }
  const save = () => writeFile(file, JSON.stringify(report, null, 2) + '\n')
  async function sample(frames) {
    const sample = await page.evaluate(
      (frames) => go.measure({ frames, mode: 'queue', warmup: 12 }),
      frames,
    )
    const query = device.timestamp
      ? await page.evaluate(
          (frames) => go.query(frames, true),
          frames.filter((_, i) => i % 6 === 3),
        )
      : []
    return { sample, query }
  }
  // Balance ordering and avoid carrying any streamed geometry across modes.
  // No timers, screenshots or explicit queue waits inside wall-clock playback.
  for (const mode of ['scalar', 'cached', 'cached', 'scalar']) {
    const doc = structuredClone(world)
    doc.render.passes.weatherCache = mode === 'cached'
    const info = await load(doc)
    const moving = await sample(route),
      still = await sample(held)
    const run = { mode, info, moving, still }
    if (playback) {
      const duration = world.camera.at(-1).at
      const result = await page.evaluate((duration) => go.playback(duration), duration)
      assert.ok(result.clock >= duration - 1 / 24)
      run.playback = { sample: result }
    }
    const { geometry } = await page.evaluate(() => go.geometryStats())
    if (cinematic) assert.ok(geometry.raster === 'direct' && geometry.failed === 0)
    assert.deepEqual(errors, [])
    runs.push(run)
    console.log(
      mode,
      'moving / held (ms)',
      timed([moving]).interval.p50,
      timed([still]).interval.p50,
      playback ? timed([run.playback], true).fps + ' FPS' : '',
    )
    await save()
  }
  function results(mode) {
    const group = runs.filter((run) => run.mode === mode)
    const moving = timed(group.map((run) => run.moving))
    const still = timed(group.map((run) => run.still))
    const played = playback
      ? timed(
          group.map((run) => run.playback),
          true,
        )
      : undefined
    assert.equal(moving.interval.n, route.length * 2)
    assert.equal(still.interval.n, held.length * 2)
    return { moving, still, playback: played }
  }
  const scalar = results('scalar'),
    cached = results('cached')
  const savings = (key) => round(100 * (1 - cached[key].interval.p50 / scalar[key].interval.p50))
  report.summary = {
    scalar,
    cached,
    savedPercent: { moving: savings('moving'), still: savings('still') },
  }
  await save()
  for (const key of ['moving', 'still'])
    console.log(key, 'fenced ms', scalar[key].interval, '→', cached[key].interval)
  console.log('Median time saved (%)', report.summary.savedPercent)
  if (playback) console.log('Unfenced playback FPS', scalar.playback.fps, '→', cached.playback.fps)
})
