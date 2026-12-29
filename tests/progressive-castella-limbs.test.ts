import assert from 'node:assert/strict'
import test from 'node:test'
import { modelWorld, type Mesh, type RenderWorld, type Vec3 } from '@everlight/rendering/host'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { add, cross, dot, sub } from 'everlight-engine/geometry'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { transform } from 'everlight-engine/spatial'
import { castellaProject } from '../examples/procedural-modeling/castella/design.ts'
import { groom } from '../examples/procedural-modeling/castella/groom.ts'
import { bindStride, period, strideAt } from '../examples/procedural-modeling/castella/stride.ts'
import { animateCastella } from '../examples/procedural-modeling/castella/walk.ts'

function read<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const skin = /^(barrel|withers|forelegs|hindlegs)_coat$/
const xyz = (p: Float32Array, i: number): Vec3 => [p[3 * i], p[3 * i + 1], p[3 * i + 2]]

// Traverse faces through their opposite half-edges. Even two separate closed
// shells sharing a single vertex would fail this connectivity check.
function continuous({ positions, indices }: Mesh) {
  const n = positions.length / 3
  const faces = new Map<number, number>()
  const edge = (i: number, j: number) => indices[i + j] * n + indices[i + ((j + 1) % 3)]
  for (let i = 0; i < indices.length; i += 3) for (let j = 0; j < 3; j++) faces.set(edge(i, j), i)
  assert.equal(faces.size, indices.length, 'duplicated directed edge')
  const seen = new Set([0])
  for (const i of seen)
    for (let j = 0; j < 3; j++) {
      const e = edge(i, j)
      const opposite = faces.get((e % n) * n + Math.floor(e / n))
      assert.ok(opposite !== undefined, 'open boundary')
      seen.add(opposite)
    }
  assert.equal(seen.size * 3, indices.length, 'detached shell')
  assert.equal(n - faces.size / 2 + seen.size, 2, 'unexpected hole or unused vertices')
}

function outward({ positions, normals, indices }: Mesh, rest?: Mesh) {
  // Ignore aspect ratio. Only count area facing away from the surface normals
  // or turning through more than a right angle during this walking cycle.
  let reversed = 0
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i],
      b = indices[i + 1],
      c = indices[i + 2]
    const direction = (v: Float32Array) => {
      const p = xyz(v, a)
      return cross(sub(xyz(v, b), p), sub(xyz(v, c), p))
    }
    const face = direction(positions)
    const normal = add(add(xyz(normals, a), xyz(normals, b)), xyz(normals, c))
    const alignment = dot(face, normal)
    assert.ok(Number.isFinite(alignment) && dot(face, face) > 0, 'invalid or collapsed triangle')
    if (alignment < 0 || (rest && dot(face, direction(rest.positions)) < 0))
      reversed += Math.hypot(...face) / 2
  }
  assert.ok(reversed < 1e-6, `${reversed * 1e6} mm² of inverted skin`)
}

function markings({ uvs, colors, positions }: Mesh) {
  assert.ok(uvs && colors)
  for (let i = 0; i < positions.length / 3; i++) {
    assert.equal(uvs[i * 2], positions[i * 3])
    assert.equal(uvs[i * 2 + 1], positions[i * 3 + 1])
    const depth: number = colors[i * 4] + colors[i * 4 + 1] / 255
    assert.ok(Math.abs(-0.7 + 1.2 * depth - positions[i * 3 + 2]) < 1e-6)
  }
}

function worldPoint(frame: RenderWorld, id: string) {
  const { position, rotation = [0, 0, 0, 1], scale = 1 } = frame.instances.find((r) => r.mesh === id)!
  const matrix = transform.trs(
    position,
    rotation,
    typeof scale === 'number' ? [scale, scale, scale] : scale,
  )
  const p = frame.meshes.find((m) => m.id === id)!.positions
  return (i: number) => transform.applyPoint(matrix, xyz(p, i))
}

// Match the original ankle and shin rings by rest position, independent
// of vertex order and the removal of the duplicate at the meridian.
function reference(raw: RenderWorld, coat: Mesh) {
  const key = (p: Float32Array, i: number) =>
    xyz(p, i)
      .map((v) => Math.round(v * 1e6))
      .join()
  const target = new Map<string, number>()
  for (let i = 0; i < coat.positions.length / 3; i++) target.set(key(coat.positions, i), i)
  const parts = raw.meshes.filter((m) => /^(forelegs|hindlegs)_(coat|hoof)$/.test(m.id))
  assert.equal(parts.length, 4)
  const match = parts.map(({ id, positions }) => {
    const hoof = id.endsWith('_hoof')
    const pairs: [number, number][] = []
    for (let i = 0; i < positions.length / 3; i++) {
      const y = positions[3 * i + 1]
      if (!hoof && (y < 0.07 || y > 0.32)) continue
      const j = hoof ? i : target.get(key(positions, i))
      assert.ok(j !== undefined, `${id} missing lower leg vertex ${i}`)
      pairs.push([i, j])
    }
    assert.ok(pairs.length)
    return { id: hoof ? id : coat.id, pairs }
  })
  const pose = bindStride(parts)
  return (frame: RenderWorld, t: number) => {
    for (const [k, part] of pose(strideAt(t)).entries()) {
      const actual = worldPoint(frame, match[k].id)
      let error = 0
      for (const [i, j] of match[k].pairs)
        error = Math.max(error, Math.hypot(...sub(actual(j), xyz(part.positions, i))))
      assert.ok(error < 1e-5, `${part.id} drifted by ${error * 1000} mm at ${t} s`)
    }
  }
}

for (const [stage, coarse, fine] of [
  ['legs', 565, 565],
  ['neck', 345, 765],
  ['finish', 765, 345],
] as const)
  test(`Castella | one continuous skin preserves the stride at the ${stage} stage`, () => {
    const source = read(readModelProjectSync(castellaProject(stage)))
    const plan = read(compileModelProject(source))
    for (const preview of [true, false]) {
      const neckLength = preview ? coarse : fine
      const model = read(plan.evaluate({ ...source.root.values, neckLength }, preview))
      const raw = modelWorld(model.artifact),
        rest = groom(raw, neckLength)
      assert.deepEqual(
        rest.meshes.map((m) => m.id).filter((id) => skin.test(id)),
        ['barrel_coat'],
      )
      assert.deepEqual(
        rest.instances.map((r) => r.mesh).filter((id) => skin.test(id)),
        ['barrel_coat'],
      )
      const coat = rest.meshes.find((m) => m.id === 'barrel_coat')!
      continuous(coat)
      outward(coat)
      const compare = reference(raw, coat),
        walk = animateCastella(rest, model)
      assert.ok(walk)
      for (const phase of [0.16, 0.35, 0.47, 0.85, 0.97]) {
        const t = period * phase,
          frame: RenderWorld = walk(0, t)
        const moved = frame.meshes.find((m) => m.id === coat.id)!
        assert.notEqual(moved.positions, coat.positions)
        assert.equal(moved.indices, coat.indices)
        assert.equal(moved.uvs, coat.uvs)
        assert.equal(moved.colors, coat.colors)
        outward(moved, coat)
        compare(frame, t)
      }
      // The shared attributes must still encode the original skin after playback.
      markings(coat)
    }
  })
