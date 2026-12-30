import assert from 'node:assert/strict'
import test from 'node:test'
import { modelWorld, type Mesh, type RenderWorld } from '@everlight/rendering/host'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { cross, dot, sub, unit } from 'everlight-engine/geometry'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { castellaProject } from '../examples/procedural-modeling/castella/design.ts'
import { growPose, growth } from '../examples/procedural-modeling/castella/growth.ts'
import { joinMuzzle } from '../examples/procedural-modeling/castella/muzzle.ts'

function read<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const source = read(readModelProjectSync(castellaProject('face')))
const plan = read(compileModelProject(source))
const mesh = (world: RenderWorld, id: string) => world.meshes.find((m) => m.id === id)!
const xyz = (v: Float32Array, i: number) => [v[3 * i], v[3 * i + 1], v[3 * i + 2]]

function checkBridge(surface: Mesh, first: number, last: number) {
  const point = (i: number) => xyz(surface.positions, i)
  for (let i = 0; i < surface.indices.length; i += 3) {
    const a = surface.indices[i],
      b = surface.indices[i + 1],
      c = surface.indices[i + 2]
    if (a < first || a >= last) continue
    const normal = unit(cross(sub(point(b), point(a)), sub(point(c), point(a))))
    for (const index of [a, b, c])
      assert.ok(dot(normal, xyz(surface.normals, index)) > 0.9, surface.id + ' triangle ' + i / 3)
  }
}

for (const preview of [true, false])
  test(
    'Giraffe | the cheek flows into the velvet nose through growth · ' + (preview ? 'preview' : 'full'),
    () => {
      for (const neckLength of [345, 765]) {
        const model = read(plan.evaluate({ ...source.root.values, neckLength }, preview))
        const raw = modelWorld(model.artifact)
        const joined = joinMuzzle(raw)
        const face = mesh(raw, 'head_honey'),
          pad = mesh(raw, 'head_velvet')
        const n = face.indices[1] - 1
        const firstVertexAfter = (surface: Mesh, z: number) =>
          Math.floor(surface.positions.findIndex((value, i) => i % 3 === 2 && value > z) / 3)
        const tip = firstVertexAfter(pad, -0.86)
        const cheek = firstVertexAfter(face, -0.737)
        assert.ok(tip > 0 && cheek > 0)
        assert.equal(mesh(joined, 'head_honey').indices, face.indices)
        for (const age of [0, 0.5, 1]) {
          const at = (world: RenderWorld) => growPose(world, growth(age), neckLength, age)
          const pose = at(joined),
            before = at(raw)
          const head = mesh(pose, 'head_honey'),
            nose = mesh(pose, 'head_velvet')
          const [fur, velvet] = [head, nose].map((m) => pose.instances.find((row) => row.mesh === m.id)!)
          assert.deepEqual(fur.position, velvet.position)
          assert.deepEqual(fur.rotation, velvet.rotation)
          assert.deepEqual(fur.scale, velvet.scale)
          for (const id of ['nose_nose', 'nose_freckle'])
            assert.deepEqual(mesh(pose, id).positions, mesh(before, id).positions)
          assert.deepEqual(
            nose.positions.subarray(0, 3 * tip),
            mesh(before, 'head_velvet').positions.subarray(0, 3 * tip),
          )
          const start = nose.positions.length / 3 - n
          for (let k = 0; k < n; k++) {
            assert.deepEqual(xyz(head.positions, k), xyz(nose.positions, start + k))
            assert.deepEqual(xyz(head.normals, k), xyz(nose.normals, start + k))
          }
          checkBridge(nose, tip - pad.indices[1], Infinity)
          checkBridge(head, 0, cheek)
        }
      }
    },
  )
