import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { onLandscape } from './landscape-host.mjs'
import { positive, timed, digest } from './landscape-metrics.mjs'

const width = positive('WIDTH', 1920, 480, 8192),
  height = positive('HEIGHT', 800, 200, 8192)
const out = process.env.OUT ?? 'artifacts/next/cinematic'
const route = process.argv.includes('--route')
const playback = process.argv.includes('--playback')
const repeat = positive('REPEAT', route ? 1 : 4, 1, 12)
await mkdir(out, { recursive: true })
await onLandscape({ width, height, gl: false }, async ({ page, system, device, load, errors }) => {
  const source = await readFile('examples/studio/worlds/08-romsdalen.json')
  const world = JSON.parse(source)
  world.render.virtualGeometry = {
    raster: 'direct',
    scans: await page.evaluate(async () => {
      const { romsdalenScans } = await import('/examples/studio/host/geology.ts')
      return romsdalenScans()
    }),
    terrain: {},
    micro: {},
  }
  world.render.passes.riverFlow = true
  const info = await load(world)
  const frames = Array.from({ length: route ? 721 : 36 }, (_, i) => i + (route ? 0 : 370))
  const runs = []
  const stats = async () => {
    const state = await page.evaluate(() => go.geometryStats())
    const { geometry: g, flow } = state
    assert.equal(g.raster, 'direct')
    assert.equal(g.failed, 0)
    assert.ok(flow.cells > 0 && flow.residual < 1e-5)
    assert.ok(g.terrain.resident <= g.terrain.slots && g.micro.triangles <= g.micro.limit)
    assert.ok(
      g.scans.length === 2 &&
        g.scans.every((s) => s.resident <= world.render.virtualGeometry.scans.pages),
    )
    assert.deepEqual(errors, [])
    return state
  }
  // GPU timestamps, fenced frame completion, and unfenced wall-clock
  // playback are different measurements. Never read pixels in these loops.
  const report = {
    system,
    device,
    worldSha256: digest(source),
    render: world.render,
    width,
    height,
    info,
  }
  const start = await stats()
  for (let i = 0; i < repeat; i++) {
    const sample = await page.evaluate((opts) => go.measure(opts), { mode: 'queue', frames, warmup: 12 })
    const query = device.timestamp
      ? await page.evaluate(
          (keys) => go.query(keys, true),
          frames.filter((_, i) => i % (route ? 30 : 6) === 0),
        )
      : []
    runs.push({ sample, query, stats: await stats() })
  }
  const queue = timed(runs)
  assert.equal(queue.interval.n, frames.length * repeat)
  console.log(
    'Fenced frame time ms',
    queue.interval,
    'CPU',
    queue.cpu.p50,
    queue.cpu.p95,
    'GPU',
    queue.gpu?.p50,
    queue.gpu?.p95,
  )
  const result = { ...report, start, queue, runs }
  const save = () =>
    writeFile(join(out, route ? 'route.json' : 'walk.json'), JSON.stringify(result, null, 2) + '\n')
  await save()
  if (process.argv.includes('--audit')) {
    const audit = await page.evaluate(async () => {
      const { auditGeometry } = await import('/examples/studio/tests/geometry-audit.mjs')
      return auditGeometry(go)
    })
    console.log('Buffer writes and micro shader builds', audit)
    result.audit = audit
    await save()
    assert.ok(
      audit.perFrame > 0 && audit.perFrame < 12 * 1024 * 1024,
      'Full terrain upload on every draw',
    )
    assert.equal(audit.microBuilds, 0, 'Rebuilt a micro shader after warmup')
  }
  if (playback) {
    const duration = world.camera.at(-1).at
    const sample = await page.evaluate((seconds) => go.playback(seconds), duration)
    result.playback = { summary: timed([{ sample }], true), sample, stats: await stats() }
    await save()
    assert.ok(sample.clock >= duration - 1 / 24)
    console.log(
      '30 s wall-clock playback',
      result.playback.summary.fps,
      'fps',
      result.playback.summary.interval,
    )
  }
})
