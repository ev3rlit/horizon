import assert from 'node:assert/strict'
import test from 'node:test'
import { modelWorld, rotate, type Mesh, type RenderWorld, type Vec3 } from '@everlight/rendering/host'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { add, cross, dot, sub, unit } from 'everlight-engine/geometry'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { transform } from 'everlight-engine/spatial'
import { bindBodyCoat } from '../examples/procedural-modeling/castella/coat.ts'
import { castellaProject, pollZ } from '../examples/procedural-modeling/castella/design.ts'
import { joinNeck, shoulders } from '../examples/procedural-modeling/castella/mantle.ts'
import { period, strideAt } from '../examples/procedural-modeling/castella/stride.ts'
import { animateCastella } from '../examples/procedural-modeling/castella/walk.ts'

function read<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const source = read(readModelProjectSync(castellaProject()))
const plan = read(compileModelProject(source))
const mesh = (world: RenderWorld, id = 'barrel_coat') => world.meshes.find((m) => m.id === id)!
const xyz = (p: Float32Array, i: number): Vec3 => [p[3 * i], p[3 * i + 1], p[3 * i + 2]]
const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(...sub(a, b))

test('Castella | the partial assembly keeps the original body until the neck arrives', () => {
  const partial = read(readModelProjectSync(castellaProject('legs')))
  const body = read(read(compileModelProject(partial)).evaluate(partial.root.values, true))
  const world = modelWorld(body.artifact)
  assert.equal(joinNeck(world), world)
  const whole = modelWorld(read(plan.evaluate(source.root.values, true)).artifact)
  const neckOnly = { ...whole, meshes: whole.meshes.filter((m) => m.id !== 'barrel_coat') }
  assert.equal(joinNeck(neckOnly), neckOnly)
})

function closedSurface({ positions, indices }: Mesh) {
  // Each directed edge has exactly one opposite edge, including at both poles.
  const edges = Array.from({ length: positions.length / 3 }, () => new Set<number>())
  for (let i = 0; i < indices.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = indices[i + j],
        b = indices[i + ((j + 1) % 3)]
      assert.ok(a !== b && !edges[a].has(b))
      edges[a].add(b)
    }
  }
  const seen = new Set([0])
  for (const a of seen)
    for (const b of edges[a]) {
      assert.ok(edges[b].has(a))
      seen.add(b)
    }
  assert.equal(seen.size, edges.length)
  assert.equal(seen.size - indices.length / 2 + indices.length / 3, 2)
}

function checkBend(rest: Mesh, posed: Mesh) {
  const { positions, indices, normals, tangents } = posed
  assert.equal(indices, rest.indices)
  assert.equal(posed.uvs, rest.uvs)
  assert.equal(posed.colors, rest.colors)
  assert.ok(tangents)
  for (let i = 0; i < positions.length / 3; i++) {
    const n = xyz(normals, i)
    assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-5)
    assert.ok(Math.abs(dot(n, Array.from(tangents.subarray(i * 4, i * 4 + 3)))) < 0.01)
    if (rest.positions[i * 3 + 2] > 0.1) assert.deepEqual(xyz(positions, i), xyz(rest.positions, i))
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i],
      b = indices[i + 1],
      c = indices[i + 2]
    const p = xyz(positions, a),
      q = xyz(positions, b),
      r = xyz(positions, c)
    const normal = unit(cross(sub(q, p), sub(r, p)))
    for (const [from, to] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      assert.ok(dot(normal, xyz(normals, from)) > 0.8)
      const length = (v: Float32Array) => distance(xyz(v, from), xyz(v, to))
      assert.ok(Math.abs(length(positions) / length(rest.positions) - 1) < 0.15)
    }
  }
}

for (const preview of [true, false])
  test(
    'Castella | a single skin bends with the poll and mane · ' + (preview ? 'preview' : 'full'),
    () => {
      for (const neckLength of [345, 565, 765]) {
        const model = read(plan.evaluate({ ...source.root.values, neckLength }, preview))
        const joined = joinNeck(modelWorld(model.artifact))
        const world = { ...joined, meshes: joined.meshes.map(bindBodyCoat) }
        assert.ok(!world.instances.some((row) => row.mesh === 'withers_coat'))
        assert.ok(!world.meshes.some((m) => m.id === 'withers_coat'))
        const coat = mesh(world)
        closedSurface(coat)
        const { uvs, colors, positions } = coat
        assert.ok(uvs && colors)
        for (let i = 0; i < positions.length / 3; i++) {
          const [x, y, z] = xyz(positions, i)
          assert.equal(uvs[2 * i], x)
          assert.equal(uvs[2 * i + 1], y)
          const byte = (k: number): number =>
            Math.max(0, Math.min(255, Math.round(255 * colors[4 * i + k])))
          assert.ok(Math.abs(-0.7 + (1.2 * (byte(0) + byte(1) / 255)) / 255 - z) < 1e-5)
        }
        const walk = animateCastella(world, model)
        assert.ok(walk)
        const poll: Vec3 = [0, 1.675 + (neckLength - 565) / 1000, pollZ]
        for (const phase of [0, 0.2, 0.44, 0.7]) {
          const t = period * phase,
            frame: RenderWorld = walk(0, t)
          const { body } = strideAt(t)
          checkBend(coat, mesh(frame))
          const place = (id: string, p: Vec3): number[] => {
            const row = frame.instances.find((r) => r.mesh === id)!
            return add(row.position, rotate(row.rotation!, p))
          }
          const neck = transform.compose(
            transform.trs(shoulders, body.neck, [1, 1, 1]),
            transform.inverse(transform.translation(shoulders)),
          )
          const expected = (p: Vec3) => transform.applyPoint(body.matrix, transform.applyPoint(neck, p))
          for (const id of ['head_honey', 'eyes_pupil'])
            assert.ok(distance(place(id, poll), expected(poll)) < 1e-6)
          for (const id of ['barrel_coat', 'mane_mane', 'mane_umber']) {
            const p = mesh(world, id).positions,
              moved = mesh(frame, id).positions
            let top = 0
            for (let j = 1; j < p.length / 3; j++) if (p[3 * j + 1] > p[3 * top + 1]) top = j
            assert.ok(distance(place(id, xyz(moved, top)), expected(xyz(p, top))) < 1e-6)
          }
        }
      }
    },
  )
