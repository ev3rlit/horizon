import assert from 'node:assert/strict'
import test from 'node:test'
import { modelWorld, rotate, type RenderWorld, type Vec3 } from '@everlight/rendering/host'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { add, geometry, mul, sub } from 'everlight-engine/geometry'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { transform } from 'everlight-engine/spatial'
import { castellaProject } from '../examples/procedural-modeling/castella/design.ts'
import { groom } from '../examples/procedural-modeling/castella/groom.ts'
import { period, strideAt } from '../examples/procedural-modeling/castella/stride.ts'
import { animateCastella } from '../examples/procedural-modeling/castella/walk.ts'

function read<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const source = read(readModelProjectSync(castellaProject()))
const plan = read(compileModelProject(source))
const limbs = 'limbs_down_coat'
const bodyDown = ['trunk_down_coat', 'barrel_down_coat', 'withers_down_coat', limbs]
const groups = [
  ['barrel_coat', 22400, bodyDown],
  ['head_honey', 4600, ['head_down_honey']],
] as const

function part(frame: RenderWorld, id: string) {
  const mesh = frame.meshes.find((m) => m.id === id)
  const row = frame.instances.find((m) => m.mesh === id)
  assert.ok(mesh && row, id)
  const vector = (p: Float32Array, i: number) => {
    const v: Vec3 = [p[3 * i], p[3 * i + 1], p[3 * i + 2]]
    return row.rotation ? rotate(row.rotation, v) : v
  }
  const point = (i: number) => add(row.position, vector(mesh.positions, i))
  const root = (i: number) => mul(add(point(i), point(i + 1)), 0.5)
  return { mesh, point, root, normal: (i: number) => vector(mesh.normals, i) }
}

// The merged sheet has no left/right buffer halves. Identify each leg once
// below the belly in the bind pose and follow the same fibres through a stride.
function legSamples(rest: RenderWorld, frame: RenderWorld) {
  const hair = part(rest, limbs)
  const moved = part(frame, limbs)
  const legs = strideAt(0).feet.map(({ key, side, front }) => ({
    key,
    side,
    front,
    low: 0,
    total: 0,
    shin: -1,
    ankle: -1,
  }))
  for (let i = 0; i < hair.mesh.indices.length; i += 3) {
    const [x, y, z] = hair.root(i)
    if (y >= 0.6) continue
    const front = z < 0
    const leg = legs.find((l) => l.side === Math.sign(x) && l.front === front)!
    leg.total++
    if (y < 0.4) {
      leg.low++
      assert.equal(Math.sign(moved.root(i)[0]), leg.side, leg.key)
    }
    if (y < 0.084) leg.ankle = i
    if (y > 0.23 && y < 0.3) leg.shin = i
  }
  for (const leg of legs) {
    // Shorter and longer necks redistribute a fixed number of strands.
    assert.ok(leg.low >= 280 && leg.total >= 500, JSON.stringify(leg))
    assert.ok(leg.ankle >= 0 && leg.shin >= 0, leg.key)
  }
  return legs
}

function attached(rest: RenderWorld, frame: RenderWorld, seconds?: number) {
  const legs = legSamples(rest, frame)
  if (seconds !== undefined) {
    const before = part(rest, limbs),
      after = part(frame, limbs)
    const { feet } = strideAt(seconds)
    for (const { key, ankle } of legs) {
      const { palette } = feet.find((foot) => foot.key === key)!
      const [x, y, z] = before.root(ankle)
      const expected = transform.applyPoint(palette[0], [x, y, z])
      assert.ok(Math.hypot(...sub(after.root(ankle), expected)) < 0.001, key)
    }
  }
  for (const [skin, count, ids] of groups) {
    const surface = part(frame, skin)
    const target = geometry.create({
      key: skin,
      positions: Array.from({ length: surface.mesh.positions.length / 3 }, (_, i) => surface.point(i)),
      corners: Array.from(surface.mesh.indices),
    })
    let strands = 0
    for (const id of ids) {
      const { mesh, root, normal } = part(frame, id)
      const p = mesh.positions
      const n = mesh.indices.length / 3
      assert.ok(n > 0 && p.length === 9 * n && p.every(Number.isFinite))
      strands += n
      // Cast in world space to cover both instance transforms and deformations.
      const samples = seconds === undefined ? [0.07, 0.33, 0.57, 0.83] : [0.33, 0.83]
      const indices =
        id === limbs
          ? legs.map((leg) => leg.shin)
          : samples.map((fraction) => 3 * Math.floor(n * fraction))
      for (const i of indices) {
        const dir = normal(i)
        const hit = geometry.raycast(sub(root(i), mul(dir, 0.003)), dir, target)
        assert.ok(
          hit && Math.abs(hit.distance - 0.003) < (seconds === undefined ? 0.0005 : 0.002),
          id + ' ' + i + ' ' + hit?.distance,
        )
      }
    }
    assert.equal(strands, count)
  }
}

for (const preview of [true, false])
  test(
    'Castella | down and ear fringe follow the moving skin · ' + (preview ? 'preview' : 'full'),
    () => {
      const model = read(plan.evaluate(source.root.values, preview))
      const rest = groom(modelWorld(model.artifact), 565)
      const down = rest.meshes.filter((mesh) => mesh.id.includes('_down_'))
      assert.equal(
        down.reduce((sum, mesh) => sum + mesh.indices.length / 3, 0),
        27000,
      )
      const pose = animateCastella(rest, model)
      assert.ok(pose)
      const walk = pose(0, 0.23)
      attached(rest, rest)
      attached(rest, walk, 0.23)
      const opposite = 0.23 + period / 2
      attached(rest, pose(0, opposite), opposite)
      for (const [side, seconds] of [
        [-1, 0.57],
        [1, 4.15],
      ]) {
        const twitch = pose(seconds, 0.23)
        const [skin, hair] = ['ears_velvet', 'ears_velvet_fringe'].map((id) => {
          const before = part(walk, id),
            after = part(twitch, id)
          const i = before.mesh.positions.findIndex((x, k) => k % 3 === 0 && side * x > 0.23) / 3
          assert.ok(i >= 0)
          const start = before.point(i),
            end = after.point(i)
          assert.ok(Math.hypot(...sub(end, start)) > 0.01)
          return { start, end }
        })
        const gap = (t: 'start' | 'end') => Math.hypot(...sub(skin[t], hair[t]))
        assert.ok(Math.abs(gap('start') - gap('end')) < 1e-6)
      }
    },
  )

test('Castella | only shoulder and leg fibres deform during a stride at either neck limit', () => {
  for (const neckLength of [345, 765]) {
    const model = read(plan.evaluate({ ...source.root.values, neckLength }, false))
    const rest = groom(modelWorld(model.artifact), neckLength)
    const pose = animateCastella(rest, model)
    assert.ok(pose)
    const walk = pose(0, 0.51)
    for (const id of bodyDown) {
      const before = part(rest, id).mesh
      const after = part(walk, id).mesh
      const fixed = id === 'trunk_down_coat' || id === 'withers_down_coat'
      assert.equal(before === after, fixed)
      assert.equal(before.positions === after.positions, fixed)
      assert.ok(before.uvs && before.colors, id)
      assert.equal(before.uvs, after.uvs)
      assert.equal(before.colors, after.colors)
      // Each batch uses the same rest-space depth interval as barrel_coat.
      for (const i of [0, before.positions.length / 3 - 1]) {
        assert.equal(before.uvs[2 * i], before.positions[3 * i])
        assert.equal(before.uvs[2 * i + 1], before.positions[3 * i + 1])
        const depth: number = before.colors[4 * i] + before.colors[4 * i + 1] / 255
        assert.ok(Math.abs(-0.7 + 1.2 * depth - before.positions[3 * i + 2]) < 1e-5, id)
      }
    }
    attached(rest, walk, 0.51)
  }
})
