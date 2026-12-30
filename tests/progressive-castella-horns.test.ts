import assert from 'node:assert/strict'
import test from 'node:test'
import { modelWorld, type RenderWorld } from '@everlight/rendering/host'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { compileModelProject } from 'everlight-engine/modeling'
import { cross, dot, sub } from 'everlight-engine/geometry'
import type { Result } from 'everlight-engine/result'
import { castellaProject } from '../examples/procedural-modeling/castella/design.ts'
import { groom } from '../examples/procedural-modeling/castella/groom.ts'
import { growPose, growth, adult } from '../examples/procedural-modeling/castella/growth.ts'
import { animateCastella } from '../examples/procedural-modeling/castella/walk.ts'

function read<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const source = read(readModelProjectSync(castellaProject()))
const plan = read(compileModelProject(source))
const xyz = (a: Float32Array, i: number) => [a[3 * i], a[3 * i + 1], a[3 * i + 2]]
const mesh = (world: RenderWorld, id: string) => world.meshes.find((m) => m.id === id)!
function joined(world: RenderWorld) {
  const scalp = mesh(world, 'head_honey'),
    horns = mesh(world, 'ossicones_honey')
  const indices = new Map(
    Array.from(
      { length: scalp.positions.length / 3 },
      (_, i) => [xyz(scalp.positions, i).join(','), i] as const,
    ),
  )
  const directed = new Set<string>()
  for (let i = 0; i < scalp.indices.length; i += 3)
    for (let j = 0; j < 3; j++)
      directed.add(scalp.indices[i + j] + '/' + scalp.indices[i + ((j + 1) % 3)])
  const p = (i: number) => xyz(horns.positions, i)
  const width = horns.indices[1]
  for (const base of [0, horns.positions.length / 6])
    for (let i = base; i < base + width - 1; i++) {
      const a = indices.get(p(i).join(',')),
        b = indices.get(p(i + 1).join(','))
      assert.ok(a !== undefined && b !== undefined)
      assert.ok(directed.has(a + '/' + b) && !directed.has(b + '/' + a))
      assert.ok(dot(xyz(scalp.normals, a), xyz(horns.normals, i)) > 0.99999)
    }
  const [head, stem] = ['head_honey', 'ossicones_honey'].map((id) =>
    world.instances.find((r) => r.mesh === id)!,
  )
  assert.deepEqual(head.position, stem.position)
  assert.deepEqual(head.rotation, stem.rotation)
  assert.deepEqual(head.scale, stem.scale)
  for (let i = 0; i < horns.indices.length; i += 3) {
    const a = horns.indices[i],
      b = horns.indices[i + 1],
      c = horns.indices[i + 2]
    if (a % (horns.positions.length / 6) > horns.positions.length / 12) continue
    const area = cross(sub(p(b), p(a)), sub(p(c), p(a)))
    assert.ok(
      [a, b, c].reduce((sum, j) => sum + dot(area, xyz(horns.normals, j)), 0) > 0,
      'folded stem ' + i,
    )
  }
}
for (const preview of [true, false])
  test(
    'Giraffe | growing shafts remain tangent to both sides of the crown · ' +
      (preview ? 'preview' : 'full'),
    () => {
      const neckLength = preview ? 345 : 765
      const model = read(plan.evaluate({ ...source.root.values, neckLength }, preview))
      const rest = groom(modelWorld(model.artifact), neckLength)
      const animate = animateCastella(rest, model)!
      joined(rest)
      for (const age of [0.5, 1]) {
        const pose = animate(age, age)
        const shape = (horns: number, facialMaturity: number) =>
          growPose(pose, growth(age, { ...adult, horns, facialMaturity }), neckLength, age)
        const normal = shape(1, 1),
          tall = shape(1.16, 1)
        joined(normal)
        joined(tall)
        joined(shape(1.16, 0))
        for (const id of ['ossicones_honey', 'ossicones_tuft', 'ossicones_tuft_fringe']) {
          const maxY = (world: RenderWorld) =>
            Math.max(...mesh(world, id).positions.filter((_, i) => i % 3 === 1))
          assert.ok(maxY(tall) > maxY(normal))
        }
      }
    },
  )
