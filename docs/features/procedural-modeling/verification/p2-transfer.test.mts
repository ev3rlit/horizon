// Independent reference rays and volumes. No texture writer or product collision adapter.
import assert from 'node:assert/strict'
import test from 'node:test'
import { Ray, Vector3 } from 'three'
import { materializeModel, openModelSource, solidVolume } from 'everlight-engine/modeling'
import { value } from '../../../../tests/support/operation.ts'
import { armorSource } from '../../../../examples/procedural-modeling/armor.ts'
import { industrialCrate } from '../../../../examples/procedural-modeling/crate.ts'

const shape = industrialCrate(10)
const port = shape.find((p) => p.id === 'port')!
const cap = port.solid.faces.find((f) => f.key[1] === 'cap')!
const mesh = value(materializeModel([port], 0)).meshes[0]

test('P2-C: rays in the matching cap give one surface at the diagonal, and none on the larger reference rim', () => {
  const reference = value(openModelSource(armorSource('reference', 10))).parts[0].solid
  const low = reference.faces.find((f) => f.key[1] === 'cap')!
  assert.deepEqual(low.key, cap.key)
  const xyz = low.vertices.map((i) => reference.vertices[i])
  assert.deepEqual(xyz[1], [4.8, 2.5, 2.8])
  const point = (n: number) => new Vector3().fromArray(mesh.positions, mesh.indices[n] * 3)
  const hits = (x: number, z: number) => {
    const ray = new Ray(new Vector3(x, 2.55, z), new Vector3(0, -1, 0))
    const heights: number[] = []
    for (const [triangle, key] of mesh.faces.entries()) {
      if (JSON.stringify(key) !== JSON.stringify(cap.key)) continue
      const i = triangle * 3
      const hit = ray.intersectTriangle(point(i), point(i + 1), point(i + 2), true, new Vector3())
      if (hit && hit.y >= 2.45) heights.push(hit.y)
    }
    return heights
  }
  // Identity transfer on the edited footprint. A seam must not borrow a side-wall hit.
  for (const [x, z] of [
    [0, 0],
    [3, 1],
    [-3, -1],
    [4.5, 2.5],
  ])
    assert.deepEqual([...new Set(hits(x, z))], [2.5])
  const coverage = [hits(0, 0), hits(xyz[1][0], xyz[1][2])].map((h) => new Set(h).size)
  assert.deepEqual(coverage, [1, 0])
})

test('P2-D: four closed stock boxes cover the casing except its through-hole', () => {
  const casing = shape.find((p) => p.id === 'casing')!
  // [minX,maxX,minZ,maxZ], all with the same Y range [-6,-2].
  const boxes = [
    [-12, -0.6, -4.5, 4.5],
    [0.6, 12, -4.5, 4.5],
    [-0.6, 0.6, -4.5, -2],
    [-0.6, 0.6, 2, 4.5],
  ]
  const stock = boxes.reduce((v, [a, b, c, d]) => v + 4 * (b - a) * (d - c), 0)
  assert.ok(Math.abs(stock - 844.8) < 1e-10)
  assert.ok(Math.abs(solidVolume(casing.solid) - stock) < 1e-10)
  const blocked = (x: number, z: number) =>
    boxes.some(([a, b, c, d]) => x >= a && x <= b && z >= c && z <= d)
  for (const sign of [-1, 1]) {
    for (const [x, z, expected] of [
      [0, 0, false],
      [0.59, 0, false],
      [0.6, 0, true],
      [0.61, 0, true],
      [0, 1.99, false],
      [0, 2, true],
      [0, 2.01, true],
    ] as const)
      assert.equal(blocked(sign * x, sign * z), expected)
  }
})
