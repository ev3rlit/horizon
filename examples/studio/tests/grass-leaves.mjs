import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { onLandscape } from './landscape-host.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'

const args = process.argv.slice(2)
const gl = args.includes('--gl')
const dir = 'artifacts/matterhorn/' + (gl ? 'webgl2' : 'webgpu') + '/leaves/'
const width = 1200,
  height = 500
const world = JSON.parse(await readFile('examples/studio/worlds/09-matterhorn.json'))
const phases = ['original', 'folded', 'light', 'dry', 'complete']
const switches = ['grassFolds', 'grassTransmission', 'grassDry', 'grassLitter']
const requested = args.filter((a) => phases.includes(a))
await mkdir(dir, { recursive: true })
await onLandscape({ width, height, gl }, async ({ page, load, system, device }) => {
  let previous
  for (const name of requested.length ? requested : phases) {
    const w = structuredClone(world)
    // Missing sub-passes are on for a colony world. Exercise the live
    // world itself as the final phase, with no overrides.
    for (const key of switches.slice(phases.indexOf(name))) w.render.passes[key] = false
    if (name === 'complete') assert.deepEqual(w, world)
    await load(w, true)
    const record = { system, device, width, height, seed: w.seed, passes: w.render.passes, frames: {} }
    const take = async (id, key = id) => {
      const { image, ...frame } = await page.evaluate((k) => go.snapshot(k), key)
      const bytes = Buffer.from(image, 'base64')
      assert.ok(frame.clearance > 0 && frame.stats.triangles > 0)
      record.frames[id] = frame
      if (previous) {
        assert.deepEqual(frame.pose, previous.frames[id].pose)
        frame.change = measureRGB(await readFile(dir + previous.name + '-' + id + '.png'), bytes)
      }
      await writeFile(dir + name + '-' + id + '.png', bytes)
      return bytes
    }
    const first = await take('underleaf')
    const { pose, clearance } = record.frames.underleaf
    const [x, y, z] = pose.eye
    const floor = y - clearance
    for (const [id, h, dx, dy, dz, fov] of [
      ['rim', 0.22, 0.97, -0.11, 0.26, 46],
      ['bed', 0.36, -0.154, -0.29, 0.07, 49],
      ['fallen', 0.46, 0.033, -0.4, 0.068, 43],
      ['sun', 0.19, 1, 0.078, 0.27, 33],
      ['side', 0.23, -0.52, -0.17, -0.64, 39],
      ['vein', 0.25, -0.41, -0.17, 0.19, 27],
    ])
      await take(id, {
        frame: 198,
        pose: { eye: [x, floor + h, z], target: [x + dx, floor + h + dy, z + dz], fov },
      })
    await take('cushion')
    await take('bank')
    await take('pass')
    record.replay = compare(first, await take('return', 'underleaf'))
    if (args.includes('--timing') && (name === 'original' || name === 'complete')) {
      const frames = Array.from({ length: 60 }, (_, i) => i * 12)
      const run = await page.evaluate((frames) => go.measure({ frames, warmup: 12 }), frames)
      const times = run.records.map((r) => r[0]).sort((a, b) => a - b)
      record.timing = {
        median: times[30],
        p95: times[56],
        meanTriangles: Math.round(run.records.reduce((s, r) => s + r[2], 0) / 60),
        run,
      }
    }
    console.log(
      name,
      record.frames.underleaf.stats.triangles,
      record.replay.mean,
      record.timing?.median,
      record.timing?.p95,
    )
    if (!requested.length && previous) {
      const check = { folded: 'vein', light: 'rim', dry: 'underleaf', complete: 'fallen' }[name]
      const delta = record.frames[check].change
      assert.ok(delta.mean > 0.1 && delta.max > 5, name + ' had no visible effect')
    }
    record.name = name
    await writeFile(dir + name + '.json', JSON.stringify(record, null, 2))
    previous = record
  }
})
