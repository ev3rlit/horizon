import assert from 'node:assert/strict'
import test from 'node:test'
import { modelWorld, type Mesh, type RenderWorld } from '@everlight/rendering/host'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { cross, dot, sub } from 'everlight-engine/geometry'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { castellaProject } from '../examples/procedural-modeling/castella/design.ts'
import { groom } from '../examples/procedural-modeling/castella/groom.ts'
import { growPose, growth } from '../examples/procedural-modeling/castella/growth.ts'
import { animateCastella } from '../examples/procedural-modeling/castella/walk.ts'

function read<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const source = read(readModelProjectSync(castellaProject('head')))
const plan = read(compileModelProject(source))
const mesh = (w: RenderWorld, id: string) => w.meshes.find((m) => m.id === id)!
const xyz = (a: Float32Array, i: number) => [a[3 * i], a[3 * i + 1], a[3 * i + 2]]

// Match the root by position, not by a presumed offset in the head buffer.
// Each directed edge on the skin has exactly one opposite on the ear.
function seam(head: Mesh, ear: Mesh) {
  const key = (m: Mesh, i: number) => xyz(m.positions, i).join(',')
  const vertex = new Map(
    Array.from({ length: head.positions.length / 3 }, (_, i) => [key(head, i), i] as const),
  )
  const edges = new Set<string>()
  for (let i = 0; i < head.indices.length; i += 3)
    for (let j = 0; j < 3; j++) edges.add(head.indices[i + j] + '/' + head.indices[i + ((j + 1) % 3)])
  const pairs: [number, number][] = []
  const stride = ear.indices[1]
  for (const start of [0, ear.positions.length / 6]) {
    for (let i = 0; i < stride - 1; i++) {
      const a = vertex.get(key(ear, start + i))
      const b = vertex.get(key(ear, start + i + 1))
      assert.ok(a !== undefined && b !== undefined)
      assert.ok(edges.has(a + '/' + b) && !edges.has(b + '/' + a))
      pairs.push([a, start + i])
    }
  }
  return pairs
}

for (const preview of [true, false])
  test(
    'Giraffe | ears share the temple edge through growth, turns and flicks · ' +
      (preview ? 'preview' : 'full'),
    () => {
      for (const earSpan of [90, 148, 210]) {
        const model = read(plan.evaluate({ ...source.root.values, earSpan }, preview))
        const rest = groom(modelWorld(model.artifact))
        const animate = animateCastella(rest, model)!
        const leaf = mesh(rest, 'ears_velvet')
        const pairs = seam(mesh(rest, 'head_honey'), leaf)
        for (const [age, t] of [
          [0, 0.73],
          [0.6, 1.005],
          [1, 7.685],
          [1, 9.09],
        ]) {
          const world = growPose(animate(t, t), growth(age), 565, age)
          const head = mesh(world, 'head_honey'),
            ear = mesh(world, 'ears_velvet')
          const [face, outer] = ['head_honey', 'ears_velvet'].map((id) =>
            world.instances.find((r) => r.mesh === id)!,
          )
          assert.deepEqual(face.position, outer.position)
          assert.deepEqual(face.rotation, outer.rotation)
          assert.deepEqual(face.scale, outer.scale)
          assert.equal(leaf.colors, ear.colors)
          assert.equal(leaf.uvs, ear.uvs)
          for (const [a, b] of pairs) {
            assert.deepEqual(xyz(head.positions, a), xyz(ear.positions, b))
            assert.deepEqual(xyz(head.normals, a), xyz(ear.normals, b))
          }
          // A coincident rim can still hide a folded triangle on a very short ear.
          const point = (i: number) => xyz(ear.positions, i)
          for (let i = 0; i < ear.indices.length; i += 3) {
            const a = ear.indices[i],
              b = ear.indices[i + 1],
              c = ear.indices[i + 2]
            if (leaf.colors![4 * a + 3] > 0.5) continue
            const normal = cross(sub(point(b), point(a)), sub(point(c), point(a)))
            const signed = [a, b, c].reduce((s, k) => s + dot(normal, xyz(ear.normals, k)), 0)
            assert.ok(signed > 0, 'fold at ' + earSpan + ' mm, ' + t + ' s')
          }
        }
      }
    },
  )
