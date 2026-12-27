import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 } from 'three'
import { Car, base } from './parts'
import { fenders } from './fender'
import { flank } from './flank'
import { endRail, nose } from './nose'

function edge(car: Car, id: string, u: number, axis = 0) {
  const part = car.parts.find((p) => p.id === id)!
  const { positions, normals, uvs } = part.mesh
  const points = new Map<number, { p: Vector3; n: Vector3 }>()
  for (let i = 0; i < positions.length / 3; i++) {
    if (uvs![2 * i + axis] !== u) continue
    const p = new Vector3()
      .fromArray(positions, i * 3)
      .applyMatrix4(part.local)
      .multiplyScalar(1000)
    const n = new Vector3().fromArray(normals!, i * 3).transformDirection(part.local)
    points.set(uvs![2 * i + 1 - axis], { p, n })
  }
  return points
}

test('The stock and flared wings join the corner without a second, finer copy of the wing chord', () => {
  for (const flare of [0, 12]) {
    const car = new Car({ ...base, flare })
    fenders(car, car.state)
    flank(car)
    for (const side of ['Left', 'Right'])
      for (const end of [-1, 1]) {
        const name = side + (end > 0 ? 'Nose' : 'Tail')
        const rail = edge(car, name, 0)
        const wing = edge(car, side + (end > 0 ? 'Front' : 'Rear') + 'Fender', end > 0 ? 1 : 0)
        assert.equal(wing.size, 17)
        assert.equal(rail.size, 17)
        for (const [t, { p, n }] of rail) {
          const peer = wing.get(t)!
          assert.ok(peer.p.distanceTo(p) < 0.001, name + ' ' + t + ' chord')
          const angle = (peer.n.angleTo(n) * 180) / Math.PI
          assert.ok(angle < 0.05, name + ' ' + t + ' angle ' + angle)
        }
        const outer = edge(car, name, 1)
        assert.equal(outer.size, 73)
        for (const [t, { p }] of outer) {
          const [x, y, z] = endRail(end, 0.25 + 0.75 * t)
          assert.ok(
            p.distanceTo(new Vector3(side === 'Left' ? -x : x, y, z)) < 0.001,
            name + ' ' + t + ' stamp',
          )
        }
      }
  }
})
test('All corner triangles have area and share their interior edges in opposing directions', () => {
  const car = new Car(base)
  flank(car)
  for (const { id, mesh } of car.parts) {
    const { indices, positions } = mesh
    const edges = new Set<string>()
    const point = (i: number) => new Vector3().fromArray(positions, i * 3)
    for (let j = 0; j < indices.length; j += 3) {
      const [a, b, c] = indices.subarray(j, j + 3)
      const area = point(b)
        .sub(point(a))
        .cross(point(c).sub(point(a)))
        .length()
      assert.ok(area > 1e-12, id + ' face ' + j / 3)
      const face = point(b)
        .sub(point(a))
        .cross(point(c).sub(point(a)))
      for (const k of [a, b, c])
        assert.ok(face.dot(new Vector3().fromArray(mesh.normals!, 3 * k)) > 0, id + ' reversed at ' + k)
      for (const [p, q] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        assert.ok(!edges.has(p + '-' + q))
        if (!edges.delete(q + '-' + p)) edges.add(p + '-' + q)
      }
    }
    assert.equal(edges.size, 2 * 28 + (id.endsWith('Sill') ? 48 : 16 + 72), id)
  }
})

test('The four corner skins retain position and tangent at the 73 matching end panel stations', () => {
  const car = new Car(base)
  flank(car)
  nose(car)
  const samples = (id: string, u: number, axis = 0) => Array.from(edge(car, id, u, axis).values())
  for (const side of [-1, 1]) {
    const lamp = samples('FrontFairing' + side, 1, 1)
    if (side < 0) lamp.reverse()
    const body = side > 0 ? 'Right' : 'Left'
    const pairs = [
      {
        id: body + 'Nose',
        adjacent: [
          ...lamp.slice(0, 49),
          ...samples('BonnetWrap' + side, side > 0 ? 1 : 0)
            .reverse()
            .slice(1),
        ],
      },
      {
        id: body + 'Tail',
        adjacent: [
          ...samples('RearBoot', side > 0 ? 1 : 0),
          ...samples('RearDeckReturn', side > 0 ? 0 : 1)
            .reverse()
            .slice(1),
        ],
      },
    ]
    for (const { id, adjacent } of pairs) {
      const skin = samples(id, 1)
      assert.equal(skin.length, 73)
      assert.equal(adjacent.length, 73)
      for (const [i, { p, n }] of skin.entries()) {
        const degrees = (n.angleTo(adjacent[i].n) * 180) / Math.PI
        assert.ok(p.distanceTo(adjacent[i].p) < 0.001, id + ' station ' + i)
        assert.ok(degrees <= 0.25, id + ' station ' + i + ' normal mismatch ' + degrees)
      }
    }
  }
})
