import assert from 'node:assert/strict'
import test from 'node:test'
import { modelWorld, type RenderWorld, type Vec3 } from '@everlight/rendering/host'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { transform } from 'everlight-engine/spatial'
import { bindPortrait } from '../examples/procedural-modeling/castella/coat.ts'
import { castellaProject } from '../examples/procedural-modeling/castella/design.ts'
import { portraitLens } from '../examples/procedural-modeling/castella/film.ts'
import { groom } from '../examples/procedural-modeling/castella/groom.ts'
import { growPose, growth, moment } from '../examples/procedural-modeling/castella/growth.ts'
import { animateCastella } from '../examples/procedural-modeling/castella/walk.ts'

function read<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const source = read(readModelProjectSync(castellaProject()))
const model = read(read(compileModelProject(source)).evaluate(source.root.values, false))
const rest = groom(modelWorld(model.artifact))
const bound = { ...rest, meshes: rest.meshes.map(bindPortrait) }
const animate = animateCastella(bound, model)!

// Remove head tilt and travel but keep the scale and placement of each facial part.
function points(world: RenderWorld, id: string, camera?: ReturnType<typeof portraitLens>) {
  const head = world.instances.find((row) => row.mesh === 'head_honey')!
  const origin = camera ?? head
  const frame = transform.trs(origin.position, origin.rotation!, [1, 1, 1])
  const { position, rotation, scale = 1 } = world.instances.find((row) => row.mesh === id)!
  const size: Vec3 = typeof scale === 'number' ? [scale, scale, scale] : scale
  const local = transform.relative(frame, transform.trs(position, rotation!, size))
  const p = world.meshes.find((mesh) => mesh.id === id)!.positions
  return Array.from({ length: p.length / 3 }, (_, i) =>
    transform.applyPoint(local, [p[3 * i], p[3 * i + 1], p[3 * i + 2]]),
  )
}

function span(vertices: Vec3[], axis: number) {
  const values = vertices.map((p) => p[axis])
  const low = Math.min(...values)
  const high = Math.max(...values)
  return { size: high - low, center: (low + high) / 2 }
}

function profile(world: RenderWorld) {
  const skull = span(points(world, 'head_honey'), 1).size
  const iris = points(world, 'eyes_iris').filter(([x]) => x > 0)
  const eye = span(iris, 1)
  const tip = points(world, 'head_velvet').reduce((a, b) => (a[2] < b[2] ? a : b))
  return {
    eyeHeight: eye.size / skull,
    aspect: eye.size / Math.hypot(span(iris, 0).size, span(iris, 2).size),
    drop: (eye.center - tip[1]) / skull,
  }
}

test('Giraffe | eyes narrow and muzzle drops within the skull as the same pose matures', () => {
  const pose = animate(0, 0)
  const calf = profile(pose)
  const at = (age: number) => profile(growPose(pose, growth(age)))
  const young = at(0.5)
  const adult = at(1)
  const sameBody = profile(growPose(pose, { ...growth(1), facialMaturity: 0 }))
  assert.ok(calf.eyeHeight > young.eyeHeight && young.eyeHeight > adult.eyeHeight)
  assert.ok(calf.drop < young.drop && young.drop < adult.drop)
  assert.ok(adult.aspect < sameBody.aspect && adult.eyeHeight < sameBody.eyeHeight)
  assert.ok(adult.drop > sameBody.drop)
  assert.deepEqual(at(0.5), young)
  assert.deepEqual(at(0), calf)
})

test('Giraffe | the eyelids still close and facial growth stays continuous during a blink', () => {
  const open = animate(0, 0)
  const closed = animate(1.24, 0)
  for (const age of [0.5, 1]) {
    const a = growPose(open, growth(age))
    const b = growPose(closed, growth(age))
    assert.ok(span(points(b, 'eyes_line'), 1).size < span(points(a, 'eyes_line'), 1).size * 0.6)
    for (const world of [a, b]) {
      for (const m of world.meshes.filter((m) => /^(eyes|head|nose|ossicones)_/.test(m.id))) {
        for (const values of [m.positions, m.normals, m.tangents])
          if (values) assert.ok(values.every(Number.isFinite), m.id)
      }
    }
    const before = growPose(closed, growth(age - 1e-5))
    const after = growPose(closed, growth(age + 1e-5))
    for (const id of ['eyes_line', 'eyes_glint', 'head_velvet', 'nose_nose', 'ossicones_tuft']) {
      const from = points(before, id)
      const to = points(after, id)
      assert.equal(to.length, from.length)
      assert.ok(
        to.every((p, i) => p.every((x, j) => Math.abs(x - from[i][j]) < 0.0002)),
        id,
      )
    }
  }
})

test('Giraffe | spots and down keep their rest coordinates while the face lengthens', () => {
  const grown = growPose(animate(0, 0), growth(1))
  for (const id of ['head_honey', 'head_down_honey', 'head_velvet', 'ossicones_honey']) {
    const mesh = bound.meshes.find((m) => m.id === id)!
    const next = grown.meshes.find((m) => m.id === id)!
    assert.notEqual(next.positions, mesh.positions)
    assert.equal(next.uvs, mesh.uvs)
    assert.equal(next.colors, mesh.colors)
    const { uvs, colors, positions } = mesh
    assert.ok(uvs && colors)
    for (let i = 0; i < positions.length / 3; i++) {
      assert.equal(uvs[i * 2], positions[i * 3])
      assert.equal(uvs[i * 2 + 1], positions[i * 3 + 1])
      const r = Math.round(colors[i * 4] * 255)
      const g = Math.round(colors[i * 4 + 1] * 255)
      const z = -1 + (0.75 * (r + g / 255)) / 255
      assert.ok(Math.abs(z - positions[i * 3 + 2]) < 0.00001)
    }
  }
})

test('Giraffe | the close-up keeps the muzzle, ears and horn tips in shot through the final glance', () => {
  const aspect = 4 / 3
  for (const t of [0, 5.5, 8.95, 9.7, 10.2, 10.5, 11.5, 12]) {
    const camera = portraitLens(t, aspect)
    const { body, travel, glance } = moment(t)
    const world = growPose(animate(t, travel), body, 565, glance)
    for (const id of ['head_velvet', 'ears_velvet_fringe', 'ossicones_tuft_fringe']) {
      for (const [x, y, z] of points(world, id, camera)) {
        const safe = -z * Math.tan(camera.fov / 2) * 0.9
        assert.ok(Math.abs(x) < safe * aspect && Math.abs(y) < safe, id + ' clipped at ' + t)
      }
    }
  }
})
