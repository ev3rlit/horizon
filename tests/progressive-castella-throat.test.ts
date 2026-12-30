import assert from 'node:assert/strict'
import test from 'node:test'
import {
  halton,
  modelWorld,
  rotate,
  type Mesh,
  type RenderWorld,
  type Vec3,
} from '@everlight/rendering/host'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { cross, dot, sub, unit } from 'everlight-engine/geometry'
import { compileModelProject, surfaceSampler } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { transform } from 'everlight-engine/spatial'
import { bindPortrait } from '../examples/procedural-modeling/castella/coat.ts'
import { castellaProject } from '../examples/procedural-modeling/castella/design.ts'
import { groom } from '../examples/procedural-modeling/castella/groom.ts'
import { bindGrowth } from '../examples/procedural-modeling/castella/presentation.ts'
import { growPose, moment } from '../examples/procedural-modeling/castella/growth.ts'
import { bindThroat, throatCuts } from '../examples/procedural-modeling/castella/throat.ts'
import { animateCastella } from '../examples/procedural-modeling/castella/walk.ts'

function read<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const source = read(readModelProjectSync(castellaProject()))
const plan = read(compileModelProject(source))
const mesh = (world: RenderWorld, id: string) => world.meshes.find((m) => m.id === id)!
const at = (p: Float32Array, i: number): Vec3 => [p[3 * i], p[3 * i + 1], p[3 * i + 2]]

function edges({ indices, positions }: Mesh) {
  const size = positions.length / 3
  const keys = new Set<number>()
  for (let i = 0; i < indices.length; i += 3)
    for (let j = 0; j < 3; j++) keys.add(indices[i + j] * size + indices[i + ((j + 1) % 3)])
  return (a: number, b: number) => keys.has(a * size + b)
}

// Matching coordinates alone would pass with the old hidden caps intact.
// Every edge on each side must occur only once, with opposing windings.
function checkBoundary(world: RenderWorld, id: string, ring: number[], offset: number) {
  const part = mesh(world, id),
    skin = mesh(world, 'throat_coat')
  const contains = edges(part),
    joined = edges(skin)
  const row = world.instances.find((r) => r.mesh === id)!
  const s = row.scale ?? 1
  const scale: Vec3 = typeof s === 'number' ? [s, s, s] : s
  const frame = transform.trs(row.position, row.rotation!, scale)
  ring.forEach((i, k) => {
    const next = (k + 1) % ring.length
    const left = contains(i, ring[next]),
      right = contains(ring[next], i)
    assert.notEqual(left, right, id)
    assert.equal(left, joined(offset + next, offset + k))
    assert.equal(right, joined(offset + k, offset + next))
    const p = transform.applyPoint(frame, at(part.positions, i))
    const [x, y, z] = at(part.normals, i)
    const normal = unit(rotate(row.rotation!, [x / scale[0], y / scale[1], z / scale[2]]))
    assert.ok(Math.hypot(...sub(p, at(skin.positions, offset + k))) < 1e-6)
    assert.ok(dot(normal, at(skin.normals, offset + k)) > 0.99999)
  })
}

function checkSurface(skin: Mesh) {
  const p = (i: number) => at(skin.positions, i)
  for (let j = 0; j < skin.indices.length; j += 3) {
    const a = skin.indices[j],
      b = skin.indices[j + 1],
      c = skin.indices[j + 2]
    const n = unit(cross(sub(p(b), p(a)), sub(p(c), p(a))))
    const facing = [a, b, c].reduce((sum, i) => sum + dot(n, at(skin.normals, i)), 0)
    assert.ok(facing > 0, 'fold near face ' + j / 3)
  }
}

// Simulate the renderer's two UNORM8 channels, then compare the actual
// 3D pigment coordinates on either side of each material boundary.
function checkCoat(rest: RenderWorld, base: number[], rim: number[]) {
  const neck = mesh(rest, 'barrel_coat')
  const head = bindPortrait(mesh(rest, 'head_honey'))
  const throat = mesh(rest, 'throat_coat')
  const pigment = (m: Mesh, i: number, start: number, span: number): Vec3 => {
    const byte = (j: number) => Math.round(Math.min(1, Math.max(0, m.colors![4 * i + j])) * 255)
    return [m.uvs![2 * i], m.uvs![2 * i + 1], start + (span * (byte(0) + byte(1) / 255)) / 255]
  }
  const throatAt = (i: number) => pigment(throat, i, -0.86, 0.66)
  const row = rest.instances.find((r) => r.mesh === head.id)!
  const frame = transform.trs(row.position, row.rotation!, [1, 1, 1])
  base.forEach((i, k) => {
    assert.ok(Math.hypot(...sub(pigment(neck, i, -0.7, 1.2), throatAt(k))) < 0.00002)
  })
  rim.forEach((i, k) => {
    const headAt = transform.applyPoint(frame, pigment(head, i, -1, 0.75))
    const v = throat.positions.length / 3 - rim.length + k
    assert.ok(Math.hypot(...sub(headAt, throatAt(v))) < 0.00002)
  })
}

for (const preview of [true, false])
  test(
    'Giraffe | continuous throat at each neck limit, through walking and turning · ' +
      (preview ? 'preview' : 'full'),
    () => {
      for (const neckLength of [345, 565, 765]) {
        const model = read(plan.evaluate({ ...source.root.values, neckLength }, preview))
        const rest = groom(modelWorld(model.artifact), neckLength)
        const { base, rim } = throatCuts(rest, neckLength)!
        const moving = animateCastella(rest, model)!
        const present = bindThroat(rest, model)
        const reference = present(rest)
        checkCoat(reference, base, rim)
        for (const t of [0.7, 5.6, 9.6, 10.7, 11.9]) {
          const { travel, glance, body } = moment(t)
          const scene = present(growPose(moving(t, travel), body, neckLength, glance, travel, rest))
          const skin = mesh(scene, 'throat_coat')
          checkBoundary(scene, 'barrel_coat', base, 0)
          checkBoundary(scene, 'head_honey', rim, skin.positions.length / 3 - rim.length)
          checkSurface(skin)
          for (const id of ['throat_coat', 'throat_down_coat']) {
            const posed = mesh(scene, id),
              bound = mesh(reference, id)
            assert.equal(posed.indices, bound.indices)
            assert.equal(posed.uvs, bound.uvs)
            assert.equal(posed.colors, bound.colors)
            assert.ok(posed.positions.every(Number.isFinite) && posed.normals.every(Number.isFinite))
          }
        }
      }
    },
  )

test('PM08 | width edits update both boundaries and all 1,250 anchored roots at fixed times', () => {
  const model = read(plan.evaluate(source.root.values, false))
  const rest = groom(modelWorld(model.artifact), 565)
  const { base, rim } = throatCuts(rest, 565)!
  const moving = animateCastella(rest, model)!
  const present = bindThroat(rest, model)
  const ref = mesh(present(rest), 'throat_coat')
  const sample = surfaceSampler(ref)
  const roots = Array.from({ length: 1250 }, (_, i) => {
    const r = halton(i + 1, 3),
      v = halton(i + 1, 5)
    const { face } = sample((i + halton(i + 1, 2)) / 1250, r, v)
    const u = Math.sqrt(r)
    return { indices: ref.indices.slice(3 * face, 3 * face + 3), weights: [1 - u, u * (1 - v), u * v] }
  })
  for (const t of [5.6, 11.9]) {
    const { travel, glance, body } = moment(t)
    const pose = moving(t, travel)
    let before: RenderWorld | undefined
    for (const widthPct of [76, 100]) {
      const motion = bindGrowth({ ...model, values: { ...model.values, widthPct } })
      const shape = { ...body, ...motion(body.age) }
      const scene = present(growPose(pose, shape, 565, glance, travel, rest))
      for (const { mesh: id } of scene.instances) {
        const { positions: p, indices, normals: n, tangents: tangent } = mesh(scene, id)
        let min = Infinity,
          error = 0
        for (let j = 0; j < indices.length; j += 3) {
          const i = 3 * indices[j],
            b = 3 * indices[j + 1],
            c = 3 * indices[j + 2]
          const x = p[b] - p[i],
            y = p[b + 1] - p[i + 1],
            z = p[b + 2] - p[i + 2],
            u = p[c] - p[i],
            v = p[c + 1] - p[i + 1],
            w = p[c + 2] - p[i + 2]
          min = Math.min(min, Math.hypot(y * w - z * v, z * u - x * w, x * v - y * u))
        }
        for (let i = 0, k = 0; i < n.length; i += 3, k += 4) {
          error = Math.max(error, Math.abs(Math.hypot(n[i], n[i + 1], n[i + 2]) - 1))
          if (tangent)
            error = Math.max(
              error,
              Math.abs(Math.hypot(tangent[k], tangent[k + 1], tangent[k + 2]) - 1),
              Math.abs(n[i] * tangent[k] + n[i + 1] * tangent[k + 1] + n[i + 2] * tangent[k + 2]),
            )
        }
        assert.ok(min > 1e-12 && error <= 1e-5, id + ' t=' + t + ' min=' + min + ' error=' + error)
      }
      const skin = mesh(scene, 'throat_coat'),
        hair = mesh(scene, 'throat_down_coat')
      checkBoundary(scene, 'barrel_coat', base, 0)
      checkBoundary(scene, 'head_honey', rim, skin.positions.length / 3 - rim.length)
      checkSurface(skin)
      if (before) {
        assert.notDeepEqual(skin.positions, mesh(before, skin.id).positions)
        assert.deepEqual(mesh(scene, 'head_honey').positions, mesh(before, 'head_honey').positions)
        assert.throws(() =>
          checkBoundary(
            {
              ...scene,
              meshes: scene.meshes.map((m) => (m.id === skin.id ? mesh(before!, skin.id) : m)),
            },
            'barrel_coat',
            base,
            0,
          ),
        )
      }
      before = scene
      assert.equal(hair.positions.length, 1250 * 9)
      let gap = 0
      roots.forEach(({ indices, weights }, i) => {
        const interpolate = (p: Float32Array) =>
          [0, 1, 2].map((k) => weights.reduce((s, w, j) => s + w * p[3 * indices[j] + k], 0))
        const origin = interpolate(skin.positions),
          n = unit(interpolate(skin.normals))
        const error = origin.map(
          (x, k) =>
            x -
            0.00035 * shape.stature * n[k] -
            (hair.positions[9 * i + k] + hair.positions[9 * i + 3 + k]) / 2,
        )
        gap = Math.max(gap, Math.hypot(...error))
      })
      assert.ok(gap < 1e-6, 'root gap ' + gap)
    }
  }
})
