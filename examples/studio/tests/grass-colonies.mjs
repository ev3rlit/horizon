import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { pipeline } from 'node:stream/promises'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { onLandscape } from './landscape-host.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'

const world = JSON.parse(await readFile('examples/studio/worlds/09-matterhorn.json'))
const gl = process.argv.includes('--gl')
const leaves = process.argv.includes('--leaves')
const dir =
  'artifacts/matterhorn/' + (gl ? 'webgl2' : 'webgpu') + (leaves ? '/leaves/motion' : '/colonies')
const width = 1200,
  height = 500
await mkdir(dir, { recursive: true })
await onLandscape({ width, height, gl }, async ({ page, load, system, device }) => {
  const results = {}
  const timing = process.argv.includes('--timing')
  for (const name of ['before', 'after']) {
    const w = structuredClone(world)
    if (!leaves && name === 'before') delete w.render.passes.grassColonies
    else assert.equal(w.render.passes.grassColonies, true)
    // The previous colony treatment is the common endpoint of both comparisons.
    if (name === (leaves ? 'before' : 'after')) {
      Object.assign(w.render.passes, {
        grassFolds: false,
        grassTransmission: false,
        grassDry: false,
        grassLitter: false,
      })
    }
    await load(w)
    const summary = (results[name] = { passes: w.render.passes, frames: {} })
    const snapshot = async (id, key = id) => {
      const { image, ...frame } = await page.evaluate((k) => go.snapshot(k), key)
      assert.ok(frame.clearance > 0 && frame.stats.triangles > 0)
      summary.frames[id] = frame
      const bytes = Buffer.from(image, 'base64')
      await writeFile(dir + '/' + name + '-' + id + '.png', bytes)
      if (name === 'after') {
        assert.deepEqual(frame.pose, results.before.frames[id].pose)
        frame.change = measureRGB(await readFile(dir + '/before-' + id + '.png'), bytes)
      }
      return bytes
    }
    const bank = await snapshot('bank')
    const { pose, clearance } = summary.frames.bank
    const [x, y, z] = pose.eye,
      floor = y - clearance
    for (const [id, h, dx, dy] of [
      ['macro', 0.3, 1, -0.32],
      ['knee', 0.72, 2.3, -0.12],
      ['walk', 1.82, 3.6, 0],
    ]) {
      await snapshot(id, {
        frame: 198,
        pose: { eye: [x, floor + h, z], target: [x - dx, floor + dy, z + 0.42 * dx], fov: 58 },
      })
      assert.ok(Math.abs(summary.frames[id].clearance - h) < 1e-6)
    }
    await snapshot('pass')
    const pass = summary.frames.pass
    const [sx, sy, sz] = pass.pose.eye
    const ground = sy - pass.clearance
    await snapshot('slope', {
      frame: 198,
      pose: { eye: [sx, ground + 0.56, sz], target: [sx - 1.2, ground - 0.25, sz - 0.75], fov: 58 },
    })
    await snapshot('overlook')
    summary.replay = compare(bank, await snapshot('return', 'bank'))
    if (timing) {
      const frames = Array.from({ length: 60 }, (_, i) => i * 12)
      const run = await page.evaluate((frames) => go.measure({ frames, warmup: 12 }), frames)
      const times = run.records.map((r) => r[0]).sort((a, b) => a - b)
      summary.timing = {
        median: times[30],
        p95: times[56],
        meanTriangles: Math.round(run.records.reduce((s, r) => s + r[2], 0) / 60),
        run,
      }
    }
    if (process.argv.includes('--motion')) {
      // Cross several tile and detail boundaries in one continuous take.
      const encoder = spawn(
        'ffmpeg',
        [
          '-v',
          'error',
          '-y',
          '-f',
          'image2pipe',
          '-framerate',
          '24',
          '-i',
          'pipe:0',
          '-an',
          '-c:v',
          'libx264',
          '-crf',
          '15',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          '+faststart',
          dir + '/' + name + '-walk.mp4',
        ],
        { stdio: ['pipe', 'ignore', 'inherit'] },
      )
      const changes = (summary.motion = [])
      async function* sequence() {
        let previous
        for (let i = 0; i < 96; i++) {
          const h = leaves ? 0.38 : 0.72
          const u = (i / 95) * (leaves ? 0.55 : 1),
            a = x - 2.8 * u,
            b = z + 1.18 * u
          const pose = { eye: [a, y, b], target: [a - 2.3, y - 0.85, b + 0.97], fov: 58 }
          const ground =
            y - (await page.evaluate((p) => go.snapshot({ frame: 198, pose: p }).clearance, pose))
          pose.eye[1] = ground + h
          pose.target[1] = ground - (leaves ? 0.48 : 0.12)
          const { image, clearance } = await page.evaluate((k) => go.snapshot(k), {
            frame: 198 + i,
            pose,
          })
          assert.ok(Math.abs(clearance - h) < 1e-5)
          const bytes = Buffer.from(image, 'base64')
          if (previous) changes.push(measureRGB(previous, bytes).mean)
          previous = bytes
          yield bytes
        }
      }
      const [[code]] = await Promise.all([once(encoder, 'close'), pipeline(sequence(), encoder.stdin)])
      assert.equal(code, 0)
      assert.ok(Math.max(...changes) < (2.5 * changes.reduce((a, b) => a + b)) / changes.length)
    }
    console.log(
      name,
      summary.frames.bank.stats.triangles,
      summary.replay.mean,
      summary.timing?.median,
      summary.timing?.p95,
      summary.timing?.meanTriangles,
    )
    await writeFile(
      dir + (timing ? '/settings-timing.json' : '/settings.json'),
      JSON.stringify({ width, height, system, device, seed: w.seed, results }, null, 2),
    )
  }
  assert.ok(results.after.frames.macro.change.mean > 1)
})
