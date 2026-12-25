// Continuous low and aerial camera paths. Render both passes at identical absolute time
// and pose. The third clip simply selects pixels on either side of a wipe.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { checkTools, encode } from '../scripts/sequence/encode.mjs'
import { sites, alpineCase, surveyPose } from './alpine-cases.mjs'
import { onLandscape } from './landscape-host.mjs'
import { digest } from './landscape-metrics.mjs'

const ascent = process.argv.includes('--ascent')
const out = process.env.OUT ?? (ascent ? 'artifacts/alpine-ascent' : 'artifacts/alpine-detail')
const id = sites[0]
const data = await readFile('examples/studio/worlds/' + id + '.json')
const world = JSON.parse(data)
const preview = process.argv.includes('--preview')
const fps = 24,
  width = 1920,
  height = 800,
  count = fps * (ascent ? 30 : 12)
const tools = checkTools()
const pose = (id) => world.bookmarks.find((b) => b.id === id)
const smooth = (x, a, b) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * t * (10 + t * (-15 + 6 * t))
}
const lerp = (x, y, t) => x + (y - x) * t
const mix = (a, b, t) => a.map((x, i) => lerp(x, b[i], t))
// Keep the meadow under the centre pixel through the entire LOD sweep.
// Exponential height gives each doubling about the same screen time.
// Only after stopping the climb do we tilt up toward the summit.
function lift(time) {
  const duration = 22,
    edge = 1.7
  const u = Math.min(time, duration)
  const ease = (t) => 0.5 * t - ((0.5 * edge) / Math.PI) * Math.sin((Math.PI * t) / edge)
  const a =
    u < edge ? ease(u) : u > duration - edge ? duration - edge - ease(duration - u) : u - 0.5 * edge
  const h = 0.72 * (510 / 0.72) ** (a / (duration - edge))
  const { pose: camera } = surveyPose(h)
  if (time > duration) {
    const t = smooth(time, duration, duration + 7.95)
    const [x, y, z] = camera.eye
    const yaw = lerp(Math.atan2(0.00005, 0.001), 0.811, t)
    const tilt = lerp(Math.atan2(0.00100125, h), 1.575, t)
    const lateral = h * Math.sin(tilt)
    camera.target = [x + Math.sin(yaw) * lateral, y - h * Math.cos(tilt), z + Math.cos(yaw) * lateral]
  }
  return camera
}
const path = Array.from({ length: count }, (_, frame) => {
  const time = frame / fps
  if (ascent)
    return { frame, pose: lift(time), edge: Math.round(width * 0.5 * (1 - smooth(time, 22.35, 24.9))) }
  const [a, b, t] =
    time < 6
      ? [pose('cushion'), pose('underleaf'), smooth(time, 0, 6)]
      : [pose('underleaf'), pose('field'), smooth(time, 6, 12)]
  const eye = mix(a.eye, b.eye, t),
    target = mix(a.target, b.target, t)
  const fov = lerp(a.fov, b.fov, t)
  // Easing leaves the start and end clear. Only the separator itself
  // is drawn outside the two original, unscaled, ungraded images.
  const wipe = 1 - 0.49 * smooth(time, 0.65, 3.1) - 0.51 * smooth(time, 5, 7.5)
  return { frame, pose: { eye, target, fov }, edge: Math.max(0, Math.round(wipe * width)) }
})
const control = ascent ? 'instanced' : 'trace'
const modes = [control, 'hybrid', 'compare']
for (const mode of modes) await mkdir(join(out, mode), { recursive: true })
const frameName = (mode, i) => join(out, mode, String(i).padStart(4, '0') + '.png')
const stamp = () => ({ minClearance: Infinity, frames: [] })
const check = {
  id,
  document: digest(data),
  width,
  height,
  count,
  fps,
  preview,
  versions: {},
  streams: {},
}
const save = () => writeFile(join(out, 'motion.json'), JSON.stringify(check, null, 2) + '\n')

await onLandscape({ width, height }, async ({ system, device, page, load, errors }) => {
  check.device = device
  check.system = system
  for (const mode of modes.slice(0, 2)) {
    const state = (check.versions[mode] = stamp())
    const signatures = new Set()
    const change = await load(alpineCase(world, mode), mode === 'hybrid')
    if (mode === 'hybrid') assert.ok(change.shared)
    for (const { frame, pose, edge } of path) {
      if (preview && frame % 18 !== 0 && frame !== count - 1) continue
      const shot = await page.evaluate((k) => go.snapshot(k), { frame, pose })
      assert.deepEqual(shot.pose, pose)
      assert.ok(Math.abs(shot.seconds - frame / fps) < 1e-6)
      assert.ok(shot.clearance > 0.22)
      if (ascent) assert.ok(Math.abs(pose.eye[1] - 953.0098642578125 - shot.clearance) < 1e-5)
      const bytes = Buffer.from(shot.image, 'base64')
      assert.equal(bytes.readUInt32BE(16), width)
      assert.equal(bytes.readUInt32BE(20), height)
      const sha256 = digest(bytes)
      assert.ok(!signatures.has(sha256))
      signatures.add(sha256)
      state.minClearance = Math.min(state.minClearance, shot.clearance)
      state.frames.push({ frame, pose, edge, seconds: shot.seconds, clearance: shot.clearance, sha256 })
      await writeFile(frameName(mode, frame), bytes)
      assert.deepEqual(errors, [])
      if (frame % fps === 0) console.log(mode, frame)
    }
    await save()
  }
})
if (!preview) {
  const compound = (check.versions.compare = stamp())
  const rows = check.versions[control].frames
  compound.minClearance = check.versions[control].minClearance
  for (const [i, { edge, pose, seconds, clearance }] of rows.entries()) {
    const right = check.versions.hybrid.frames[i]
    assert.deepEqual(
      { pose, seconds, clearance },
      { pose: right.pose, seconds: right.seconds, clearance: right.clearance },
    )
    const a = await readFile(frameName(control, i))
    const b = await readFile(frameName('hybrid', i))
    let result = b
    if (edge === width) result = a
    else if (edge > 0) {
      const left = PNG.sync.read(a),
        full = PNG.sync.read(b)
      for (let y = 0; y < height; y++) {
        const start = y * width * 4,
          cut = start + edge * 4
        left.data.copy(full.data, start, start, cut)
        full.data.fill(247, cut, cut + 3)
      }
      result = PNG.sync.write(full, { deflateLevel: 3 })
    }
    compound.frames.push({ frame: i, edge, sha256: digest(result) })
    await writeFile(frameName('compare', i), result)
  }
  for (const mode of modes) {
    const file = join(out, mode + '.mp4')
    const { stream, sha256 } = await encode(
      join(out, mode),
      { width, height, fps, start: 0, end: count, stride: 1 },
      tools,
      { pattern: '%04d.png', destination: file },
    )
    check.streams[mode] = { stream, sha256 }
    console.log(mode, stream.nb_read_frames, stream.duration)
  }
  await save()
}
