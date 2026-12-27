import assert from 'node:assert/strict'
import test from 'node:test'
import type { SolidPart } from '../../../packages/engine/src/modeling/index.js'
import { car } from './car.js'
import type { V } from './kit.js'
import { openProject, project } from './project.js'

function at({ matrix: m }: SolidPart, [x, y, z]: V = [0, 0, 0]): V {
  const axis = (i: number) => m[9 + i] + x * m[i] + y * m[i + 3] + z * m[i + 6]
  return [axis(0), axis(1), axis(2)]
}
function near(a: number, b: number) {
  assert.ok(Math.abs(a - b) < 1e-6, a + ' != ' + b)
}

test('Car steers all front wheel trim around the axle ends without moving the body or rear wheels', () => {
  const original = project('car', car())
  const base = openProject(original).model.parts
  for (const angle of [-0.55, 0, 0.48, 0.55]) {
    const doc = project('car', car(angle))
    assert.deepEqual(doc.assets, original.assets)
    const { model, artifact } = openProject(JSON.parse(JSON.stringify(doc)))
    const parts = new Map(model.parts.map((p) => [p.id, p]))
    const meshes = new Map(artifact.instances.map((i) => [i.part, i.mesh]))
    assert.deepEqual([...parts.keys()], original.source.outputs)
    const moving = new Set<string>()
    for (const side of [-1, 1]) {
      const name = side < 0 ? 'Left' : 'Right'
      for (const end of ['front', 'rear']) {
        const id = end + name
        const wheel = parts.get(id + 'Tire')!
        const [x, y, z] = at(wheel)
        near(x, side * 0.74)
        near(y, 0.326)
        near(z, end === 'front' ? 1.03 : -1.03)
        const axle = parts.get(end === 'front' ? 'noseAxle' : 'tailAxle')!
        at(axle, [0, side < 0 ? 0 : 1, 0]).forEach((v, i) => near(v, at(wheel)[i]))
        assert.equal(meshes.get(id + 'Tire'), meshes.get('frontLeftTire'))
        const heading = end === 'front' ? angle : 0
        near(wheel.matrix[3], side * Math.cos(heading))
        near(wheel.matrix[5], -side * Math.sin(heading))
        const cap = at(parts.get(id + 'Cap')!)
        at(wheel, [0, 0.177, 0]).forEach((v, i) => near(v, cap[i]))

        const points = wheel.solid.vertices.map((v) => at(wheel, v))
        near(Math.min(...points.map((p) => p[1])), 0)
        near(Math.max(...points.map((p) => p[1])), 0.652)
        const radius = (p: V) => Math.hypot(p[1] - y, p[2] - z)
        for (const suffix of ['Arch', 'Lip']) {
          const arch = parts.get(id + suffix)!
          const inner = Math.min(...arch.solid.vertices.map((p) => radius(at(arch, p))))
          assert.ok(Math.max(...points.map(radius)) < inner, id + suffix)
        }
        if (end === 'rear') continue
        const trim = [
          'Tire',
          'Rim',
          'Disc',
          'Hub',
          'Cap',
          ...Array.from({ length: 8 }, (_, i) => 'Vent' + i),
        ]
        for (const suffix of trim) {
          const key = id + suffix
          moving.add(key)
          const before = base.find((p) => p.id === key)!.matrix
          const after = parts.get(key)!.matrix
          // Rotate each basis vector and the offset of each piece from the hub.
          for (const i of [0, 3, 6, 9]) {
            const dx = before[i] - (i === 9 ? x : 0)
            const dz = before[i + 2] - (i === 9 ? z : 0)
            near(after[i], dx * Math.cos(angle) + dz * Math.sin(angle) + (i === 9 ? x : 0))
            near(after[i + 1], before[i + 1])
            near(after[i + 2], dz * Math.cos(angle) - dx * Math.sin(angle) + (i === 9 ? z : 0))
          }
        }
      }
    }
    for (const part of base) {
      if (!moving.has(part.id)) assert.deepEqual(parts.get(part.id)!.matrix, part.matrix, part.id)
    }
  }
})

test('Car rejects invalid and out-of-range steering angles', () => {
  for (const angle of [-0.551, 0.551, Infinity, -Infinity, NaN])
    assert.throws(() => car(angle), RangeError)
})
