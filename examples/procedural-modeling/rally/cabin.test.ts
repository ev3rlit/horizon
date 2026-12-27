import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 } from 'three'
import { cabin } from './cabin'
import { nose } from './nose'
import { base, Car } from './parts'

const car = new Car(base)
cabin(car)
nose(car)
function mesh(id: string) {
  const part = car.parts.find((p) => p.id === id)
  assert.ok(part, id)
  return part.mesh
}

// Select the actual exported sheet edges, including both corners, not the
// mathematical functions from which each participant was tessellated.
function edge(id: string, v: number) {
  const { positions, normals, uvs } = mesh(id)
  const row = []
  for (let i = 0; i < positions.length / 3; i++) {
    if (uvs![2 * i + 1] !== v) continue
    const point = new Vector3().fromArray(positions, 3 * i)
    const normal = new Vector3().fromArray(normals!, 3 * i)
    row.push({ point, normal })
  }
  assert.equal(row.length, 49, id)
  return row.sort((a, b) => a.point.x - b.point.x)
}
test('Each windshield seats at the roof and sill on the same 49 fabricated vertices', () => {
  for (const [glass, sill, end] of [
    ['TopScreen', 'TopScuttle', 1],
    ['TopRearGlass', 'TopBacklightReturn', 0],
  ] as const) {
    for (const v of [0, 1]) {
      const frame = v ? edge('TopRoof', end) : edge(sill, 0)
      const flange = edge(glass + (v ? 'Header' : 'Flange'), 0)
      for (const [i, { point, normal }] of edge(glass, v).entries()) {
        assert.ok(point.distanceTo(frame[i].point) < 1e-7, glass)
        assert.ok(point.distanceTo(flange[i].point) < 1e-7, glass)
        assert.ok((end ? 1 : -1) * normal.z > 0, glass)
      }
    }
  }
})
test('Deck and backlight fold preserve both position and surface normal along the full join', () => {
  const frame = edge('RearDeckReturn', 0)
  for (const [i, { point, normal }] of edge('TopBacklightReturn', 1).entries()) {
    assert.ok(point.distanceTo(frame[i].point) < 1e-7)
    assert.ok(normal.angleTo(frame[i].normal) < 1e-5)
  }
})
test('Closed rocker skins and end caps share every vertex and retain finite edge normals', () => {
  for (const [side, sign] of [
    ['Left', -1],
    ['Right', 1],
  ] as const) {
    const rocker = mesh(side + 'BodyRocker')
    for (const end of [-1, 1]) {
      const cap = mesh(side + 'BodySillEnd' + end)
      const rail = (sheet: typeof rocker, u: number) => {
        const points = []
        for (let i = 0; i < sheet.positions.length / 3; i++) {
          if (sheet.uvs![2 * i] !== u) continue
          const normal = new Vector3().fromArray(sheet.normals!, 3 * i)
          assert.ok(Math.abs(normal.length() - 1) < 1e-5)
          points.push(new Vector3().fromArray(sheet.positions, 3 * i))
        }
        return points
      }
      const u = end * sign < 0 ? 1 : 0
      const rim = rail(rocker, u)
      assert.equal(rim.length, 25)
      assert.deepEqual(rim, rail(cap, u))
    }
  }
})
