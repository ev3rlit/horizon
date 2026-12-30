import assert from 'node:assert/strict'
import test from 'node:test'
import { modelWorld, type RenderWorld, type Vec3 } from '@everlight/rendering/host'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { transform } from 'everlight-engine/spatial'
import { castellaProject } from '../examples/procedural-modeling/castella/design.ts'
import { groom } from '../examples/procedural-modeling/castella/groom.ts'
import {
  adult,
  duration,
  growPose,
  growth,
  moment,
} from '../examples/procedural-modeling/castella/growth.ts'
import { strideAt } from '../examples/procedural-modeling/castella/stride.ts'
import { animateCastella } from '../examples/procedural-modeling/castella/walk.ts'

function read<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const source = read(readModelProjectSync(castellaProject()))
const model = read(read(compileModelProject(source)).evaluate(source.root.values, false))
const rest = groom(modelWorld(model.artifact))
const animate = animateCastella(rest, model)!
function frame(t: number) {
  const { body, travel, glance } = moment(t)
  return growPose(animate(t, travel), body, model.dimensions.neckLength, glance, travel, rest)
}

function placed(world: RenderWorld, id: string) {
  const { position, rotation = [0, 0, 0, 1], scale = 1 } = world.instances.find((r) => r.mesh === id)!
  const size: Vec3 = typeof scale === 'number' ? [scale, scale, scale] : scale
  const matrix = transform.trs(position, rotation, size)
  const p = world.meshes.find((m) => m.id === id)!.positions
  return Array.from({ length: p.length / 3 }, (_, i) =>
    transform.applyPoint(matrix, [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]),
  )
}

test('Giraffe | age changes proportions in the same pose and can be scrubbed backwards', () => {
  assert.deepEqual(growth(-1), growth(0))
  assert.deepEqual(growth(2), growth(1))
  assert.throws(() => growth(NaN), RangeError)
  const pose = animate(0, 0)
  const before = structuredClone(pose)
  const measure = (age: number) => {
    const world = growPose(pose, growth(age))
    const head = placed(world, 'head_honey').map((p) => p[1])
    const height = Math.max(...placed(world, 'ossicones_tuft').map((p) => p[1]))
    return { height, ratio: (Math.max(...head) - Math.min(...head)) / height }
  }
  const calf = measure(0),
    young = measure(0.5),
    adult = measure(1)
  assert.ok(calf.height < young.height && young.height < adult.height)
  assert.ok(adult.height > 2 * calf.height)
  assert.ok(calf.ratio > young.ratio && young.ratio > adult.ratio)
  assert.deepEqual(measure(0.5), young)
  assert.deepEqual(growPose(pose, growth(0)), before)
})

test('Giraffe | shortening the neck moves the skull and leaves the entire hoof placement unchanged', () => {
  const pose = animate(0, 0)
  const full = growPose(pose, growth(1))
  const short = growPose(pose, growth(1, { ...adult, neckExtension: adult.neckExtension - 0.1 }))
  const tips = placed(full, 'ossicones_tuft_fringe')
  const lower = placed(short, 'ossicones_tuft_fringe')
  assert.ok(tips.every((p, i) => Math.abs(p[1] - lower[i][1] - adult.stature * 0.1) < 1e-6))
  for (const id of ['forelegs_hoof', 'hindlegs_hoof'])
    assert.deepEqual(placed(short, id), placed(full, id))
})

test('Giraffe | growth preserves fused topology, coat coordinates and finite hair through the turn', () => {
  assert.ok(rest.meshes.some((m) => m.id === 'limbs_down_coat'))
  assert.ok(rest.meshes.some((m) => m.id === 'ossicones_tuft_fringe'))
  for (const t of [0, duration / 2, duration]) {
    const world = frame(t)
    assert.equal(world.meshes.length, rest.meshes.length)
    for (const [i, m] of world.meshes.entries()) {
      const original = rest.meshes[i]
      assert.equal(m.id, original.id)
      assert.equal(m.indices, original.indices)
      assert.equal(m.uvs, original.uvs)
      assert.equal(m.colors, original.colors)
      for (const a of [m.positions, m.normals, m.tangents])
        if (a) assert.ok(a.every(Number.isFinite), m.id)
    }
  }
})

test('Giraffe | the skin, ankle hair and head move continuously across the growth and halt boundaries', () => {
  const stop = moment(duration).travel
  for (const t of [1.35, 9.5, stop - 0.09, stop + 0.09]) {
    const a = frame(t - 1e-5),
      b = frame(t + 1e-5)
    for (const id of ['barrel_coat', 'limbs_down_coat', 'head_honey']) {
      const from = placed(a, id)
      const to = placed(b, id)
      const jump = to.some((p, i) => p.some((x, j) => Math.abs(x - from[i][j]) > 0.0002))
      assert.ok(!jump, id + ' jumped at ' + t)
    }
  }
})

test('Giraffe | each planted sole keeps the same footprint through growth and braking', () => {
  const locked = new Map<string, Vec3>()
  for (let i = 0; i <= duration * 10; i++) {
    const t = i / 10
    const { travel, distance } = moment(t)
    const world = frame(t)
    for (const { key, front, side, planted } of strideAt(travel).feet) {
      const points = placed(world, front ? 'forelegs_hoof' : 'hindlegs_hoof').filter(
        (p) => p[0] * side > 0,
      )
      const [x, y, z] = points.reduce((a, b) => (a[1] <= b[1] ? a : b))
      assert.ok(y >= -1e-6, key + ' penetrated floor at ' + t)
      if (!planted) {
        locked.delete(key)
        continue
      }
      const contact: Vec3 = [x, y, z - distance]
      if (!locked.has(key)) locked.set(key, contact)
      const [u, , v] = locked.get(key)!
      assert.ok(Math.hypot(x - u, y, z - distance - v) < 1e-6, key + ' slipped at ' + t)
    }
    assert.ok(locked.size >= 2)
  }
  assert.equal(locked.size, 4)
  assert.equal(moment(duration).distance, moment(duration - 0.5).distance)
})
