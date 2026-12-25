import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { parseWorld, worldSchema } from '../packages/engine/src/world'
import { evaluate, Transport, FlyCamera, cameraAt } from '../packages/engine/src/time'
import { generate } from '../packages/engine/src/architecture'
import { decodeElevation } from '../packages/engine/src/elevation'
import { heightAt, noise, terrainMesh } from '../packages/engine/src/terrain'
import { setKey, timecode } from '../packages/engine/src/shot'

const worlds = readdirSync('examples/studio/worlds')
  .filter((x) => x.endsWith('.json'))
  .map((f) => parseWorld(readFileSync('examples/studio/worlds/' + f, 'utf8')))
const world = worlds[0]
const close = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) < e, a + ' vs ' + b)

test('Core modules are independent from the desktop shell and graphics backend', () => {
  for (const file of readdirSync('packages/engine/src').filter((f) => f.endsWith('.ts'))) {
    const code = readFileSync('packages/engine/src/' + file, 'utf8')
    assert.doesNotMatch(code, /from ['"](?:three|react|electron|\.\.\/)/)
  }
})
test('Strict schema rejects invalid ranges, types, times and unknown keys', () => {
  for (const changes of [
    { version: 2 },
    { seed: -1 },
    { seed: '123' },
    { foo: true },
    { camera: [] },
    { camera: [world.camera[1], world.camera[0]] },
    { camera: [world.camera[0], world.camera[0]] },
    { render: { exposure: 1, resolution: 0 } },
    { environment: { ...world.environment, clouds: 1.3 } },
    { camera: [{ ...world.camera[0], eye: world.camera[0].target }, world.camera[1]] },
  ]) {
    assert.equal(worldSchema.safeParse({ ...world, ...changes }).success, false)
  }
  assert.throws(() => parseWorld('{'))
})
test('Noise wraps at both positive and negative lattice boundaries', () => {
  for (const u of [-2.6, -0.01, 0, 0.38, 3.4]) close(noise(u, 0.45, 9, 7), noise(u + 8, 8.45, 9, 7))
})
test('Terrain is reproducible, indexed and wound upwards', () => {
  const mesh = terrainMesh(world, 32)
  assert.deepEqual(terrainMesh(world, 32), mesh)
  assert.notDeepEqual(terrainMesh({ ...world, seed: world.seed + 1 }, 32).positions, mesh.positions)
  const p = mesh.positions
  assert.ok(p.every(Number.isFinite))
  assert.equal(mesh.indices.length, 32 * 32 * 6)
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = mesh.indices.slice(i, i + 3).map((j) => j * 3)
    assert.ok((p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2]) > 0)
  }
})
for (const w of worlds) {
  test(w.name + ' evaluates independently of playback history', async () => {
    const id = w.terrain.elevation?.id
    const grid = id
      ? await decodeElevation(id, readFileSync('examples/studio/worlds/relief/' + id + '.r16.gz'))
      : undefined
    for (const { eye, target, at, fov } of w.camera) {
      assert.deepEqual(cameraAt(w.camera, at), { eye, target, fov })
    }
    const a = evaluate(w, 4.3)
    evaluate(w, 20)
    assert.deepEqual(evaluate(w, 4.3), a)
    close(Math.hypot(...a.sun), 1)
    assert.equal(evaluate(w, -5).t, 0)
    assert.equal(evaluate(w, 5000).t, w.camera.at(-1)!.at)
    // Retain the 3 m aerial floor. The on-foot tracks have a separate
    // mesh, water and boulder sweep in alpine.test.ts and coast.test.ts.
    const foot = id === 'jungfrau' || id === 'romsdalen' || id === 'matterhorn' || w.terrain.profile === 'coast'
    const margin = foot ? 1.5 : 3
    for (let t = 0; t <= w.camera.at(-1)!.at; t += 1 / 24) {
      const {
        eye: [x, y, z],
      } = cameraAt(w.camera, t)
      assert.ok(
        y > Math.max(heightAt(w, x, z, 1, grid), w.water?.level ?? -Infinity) + margin,
        'camera intersects ground at ' + t,
      )
    }
  })
  test(w.name + ' generated sections have orthogonal right-handed axes', () => {
    const sections = generate(w.architecture.features, w.seed)
    assert.equal(sections.length > 0, w.architecture.features.length > 0)
    assert.deepEqual(generate(w.architecture.features, w.seed), sections)
    for (const { x, y, z } of sections) {
      close(x[0] * y[0] + x[1] * y[1] + x[2] * y[2], 0)
      const det =
        x[0] * (y[1] * z[2] - z[1] * y[2]) -
        y[0] * (x[1] * z[2] - z[1] * x[2]) +
        z[0] * (x[1] * y[2] - y[1] * x[2])
      close(det / (Math.hypot(...x) * Math.hypot(...y) * Math.hypot(...z)), 1)
    }
  })
}
test('Transport loops, clamps, pauses and restarts without accumulating seek error', () => {
  const c = new Transport(2)
  c.advance(1)
  assert.equal(c.time, 0)
  c.rate = 2
  c.play()
  c.advance(5.25)
  close(c.time, 0.5)
  c.loop = false
  c.advance(10)
  assert.equal(c.time, 2)
  assert.equal(c.playing, false)
  c.play()
  assert.equal(c.time, 0)
  c.seek(1 / 24)
  assert.equal(timecode(c.time), '00:00:01')
  assert.equal(timecode(60), '01:00:00')
})
test('Free camera preserves focus, normalizes movement and writes subsecond keys', () => {
  const initial = cameraAt(world.camera, 2)
  const fly = new FlyCamera(initial)
  fly.pose().target.forEach((v, i) => close(v, initial.target[i]))
  fly.move(1, 1, 0, 60)
  close(Math.hypot(...fly.eye.map((v, i) => v - initial.eye[i])), 60)
  fly.look(2, 100000)
  assert.ok(fly.pose().target.every(Number.isFinite))
  const track = structuredClone(world.camera)
  const at = setKey(track, 2.002, fly.pose())
  assert.equal(at, 2)
  setKey(track, 2.004, fly.pose())
  assert.equal(track.length, world.camera.length + 1)
  assert.deepEqual(cameraAt(track, at), fly.pose())
})
test('Editor schema follows the world input contract', () => {
  const schema = JSON.parse(readFileSync('docs/schemas/world.schema.json', 'utf8'))
  assert.deepEqual(schema, worldSchema.toJSONSchema({ io: 'input' }))
})
test('Rejected camera keys never corrupt the current timeline', () => {
  const track = structuredClone(world.camera)
  const pose = cameraAt(track, 1)
  pose.eye[0] = 60000
  assert.throws(() => setKey(track, 1, pose), /50 km/)
  assert.deepEqual(track, world.camera)
})

import { quality, qualityMode, rasterSize } from '../packages/engine/src/policy'
test('Quality presets leave source unchanged and respect raster limits', () => {
  const draft = quality(world, 'draft')
  assert.deepEqual(draft.render, {
    exposure: world.render.exposure,
    resolution: 0.5,
    terrainCells: 384,
    bloom: 0,
  })
  assert.equal(world.render.terrainCells, 384)
  assert.equal(qualityMode(draft.render), 'draft')
  assert.equal(qualityMode(quality(draft, 'full').render), 'full')
  assert.equal(qualityMode({ ...draft.render, resolution: 0.55 }), 'custom')
  assert.deepEqual(rasterSize(8000, 4000, 2, 8192), [8192, 4096])
  assert.deepEqual(rasterSize(1, 1, 0.4, 8192), [1, 1])
})
