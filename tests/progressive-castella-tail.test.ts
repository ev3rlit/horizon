import assert from 'node:assert/strict'
import test from 'node:test'
import { modelWorld, type Mesh, type RenderWorld } from '@everlight/rendering/host'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { cross, dot, geometry, sub, unit } from 'everlight-engine/geometry'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { castellaProject } from '../examples/procedural-modeling/castella/design.ts'
import { groom } from '../examples/procedural-modeling/castella/groom.ts'
import { growPose, growth } from '../examples/procedural-modeling/castella/growth.ts'
import { animateCastella } from '../examples/procedural-modeling/castella/walk.ts'

function read<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const source = read(readModelProjectSync(castellaProject()))
const plan = read(compileModelProject(source))
const mesh = (world: RenderWorld, id: string) => world.meshes.find((m) => m.id === id)!
const xyz = (p: Float32Array, i: number) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]
function checkFaces(m: Mesh) {
  const p = (i: number) => xyz(m.positions, i)
  for (let i = 0; i < m.indices.length; i += 3) {
    const [a, b, c] = m.indices.subarray(i, i + 3)
    const area = cross(sub(p(b), p(a)), sub(p(c), p(a)))
    assert.ok([a, b, c].reduce((s, j) => s + dot(area, xyz(m.normals, j)), 0) > 0, m.id + ' at ' + i)
  }
}
for (const preview of [false, true])
  test(
    'Giraffe | tail root stays on the rump and the brush shares the moving shaft rim · ' +
      (preview ? 'preview' : 'full'),
    () => {
      const model = read(plan.evaluate(source.root.values, preview))
      const rest = groom(modelWorld(model.artifact))
      const animate = animateCastella(rest, model)!
      const shaft = mesh(rest, 'tail_honey')
      const body = mesh(rest, 'barrel_coat')
      const skin = geometry.create({
        key: body.id,
        positions: Array.from({ length: body.positions.length / 3 }, (_, i) => xyz(body.positions, i)),
        corners: Array.from(body.indices),
      })
      const width = shaft.indices[1]
      const start = shaft.positions.length / 3 - width
      const anchors = Array.from({ length: width }, (_, i) => {
        const [x, y, z] = xyz(shaft.positions, start + i)
        const hit = geometry.raycast([x, y, 0.6], [0, 0, -1], skin)!
        assert.ok(Math.abs(hit.position[2] - z) < 1e-6)
        const normal = [0, 1, 2].map((axis) =>
          hit.pointKeys.reduce(
            (s, key, j) => s + body.normals[3 * Number(key) + axis] * hit.anchor.bary[j],
            0,
          ),
        )
        assert.ok(dot(unit(normal), xyz(shaft.normals, start + i)) > 0.99999)
        const red = Math.round(shaft.colors![4 * (start + i)] * 255)
        const green = Math.round(shaft.colors![4 * (start + i) + 1] * 255)
        assert.ok(Math.abs(0.3 + (0.4 * (red + green / 255 - 0.5)) / 255 - z) < 0.000004)
        return hit
      })
      for (const t of [0, 2.4, 3.01, 7.02]) {
        const frame = growPose(animate(t, t), growth(t / 7), 565, 0, t, rest)
        const coat = mesh(frame, 'barrel_coat'),
          stem = mesh(frame, 'tail_honey'),
          tuft = mesh(frame, 'tail_tuft')
        const rows = ['tail_honey', 'barrel_coat', 'tail_tuft'].map((id) =>
          frame.instances.find((r) => r.mesh === id)!,
        )
        for (const r of rows.slice(1)) {
          assert.deepEqual(r.position, rows[0].position)
          assert.deepEqual(r.rotation, rows[0].rotation)
          assert.deepEqual(r.scale, rows[0].scale)
        }
        assert.equal(stem.colors, shaft.colors)
        assert.equal(stem.uvs, shaft.uvs)
        checkFaces(stem)
        checkFaces(tuft)
        anchors.forEach(({ pointKeys, anchor }, i) => {
          for (let j = 0; j < 3; j++) {
            const expect = pointKeys.reduce(
              (s, key, k) => s + coat.positions[Number(key) * 3 + j] * anchor.bary[k],
              0,
            )
            assert.ok(Math.abs(stem.positions[3 * (start + i) + j] - expect) < 1e-6)
          }
          const tip = tuft.positions.length / 3 - width + i
          assert.deepEqual(xyz(stem.positions, i), xyz(tuft.positions, tip))
          assert.deepEqual(xyz(stem.normals, i), xyz(tuft.normals, tip))
        })
      }
    },
  )
