import assert from 'node:assert/strict'
import test from 'node:test'
import { modelWorld, validateWorld, type Mesh } from '@everlight/rendering/host'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { add, dot, geometry, mul, sub } from 'everlight-engine/geometry'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { castellaProject } from '../examples/procedural-modeling/castella/design.ts'
import { fringe } from '../examples/procedural-modeling/castella/fringe.ts'

function read<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const source = read(readModelProjectSync(castellaProject('head')))
const plan = read(compileModelProject(source))
const xyz = (data: Float32Array, i: number) => Array.from(data.subarray(i * 3, i * 3 + 3))

function checkFibres(skin: Mesh, hair: Mesh) {
  const ear = skin.id === 'ears_velvet'
  const original = geometry.create({
    key: skin.id,
    positions: Array.from({ length: skin.positions.length / 3 }, (_, i) => xyz(skin.positions, i)),
    corners: Array.from(skin.indices),
  })
  const { positions, normals, colors, uvs } = hair
  assert.equal(hair.id, skin.id + '_fringe')
  assert.ok(uvs && colors && colors.every((c) => c >= 0 && c <= 1))
  const sides = [0, 0]
  let combed = 0
  for (let i = 0; i < positions.length / 3; i += 5) {
    const root = mul(add(xyz(positions, i), xyz(positions, i + 1)), 0.5)
    const delta = sub(xyz(positions, i + 4), root)
    const normal = xyz(normals, i)
    const length = Math.hypot(...delta)
    assert.ok(Math.abs(Math.hypot(...normal) - 1) < 1e-5)
    assert.ok(length > 0.005 && length < 0.02)
    const rise = dot(normal, delta)
    assert.ok(rise > 0.001 && rise < length * 0.7)
    if ((ear ? delta[0] * Math.sign(root[0]) : delta[1]) > 0) combed++
    const side = Number(root[0] > 0)
    // Independently cast from representative embedded roots through the original skin.
    if (sides[side]++ % 401 === 0) {
      const hit = geometry.raycast(root, normal, original)
      assert.ok(hit && hit.distance > 0 && hit.distance < 0.0004)
    }
  }
  assert.ok(sides[0] >= 1000 && sides[0] === sides[1])
  assert.ok(combed > 0.9 * (sides[0] + sides[1]))
}

for (const preview of [true, false])
  test(
    'Castella | combed fibres follow both ears and horn caps at input limits · ' +
      (preview ? 'preview' : 'full'),
    () => {
      for (const limit of ['min', 'max'] as const) {
        const values = {
          ...source.root.values,
          neckLength: plan.bounds(source.root.values, 'neckLength')[limit],
          earSpan: plan.bounds(source.root.values, 'earSpan')[limit],
        }
        const world = modelWorld(read(plan.evaluate(values, preview)).artifact)
        const generated = world.meshes.flatMap((skin) => {
          const hair = fringe(skin)
          if (!hair) return []
          checkFibres(skin, hair)
          return [hair]
        })
        assert.equal(generated.length, 2)
        validateWorld({ ...world, meshes: [...world.meshes, ...generated] })
      }
    },
  )

test('Castella | grooming is repeatable and leaves the source sheets intact', () => {
  const world = modelWorld(read(plan.evaluate(source.root.values, false)).artifact)
  for (const mesh of world.meshes) {
    if (!['ears_velvet', 'ossicones_tuft'].includes(mesh.id)) {
      assert.equal(fringe(mesh), undefined)
      continue
    }
    const copy = structuredClone(mesh)
    assert.deepEqual(fringe(mesh), fringe(mesh))
    assert.deepEqual(mesh, copy)
  }
})
