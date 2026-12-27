import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 } from 'three'
import { buildV4, buildCar } from './car'
import { stripe } from './reflection'
import { checkSeams } from './seams'
import { base, edited } from './parts'

const car = buildV4()
test('C-42 tests the same five adjacent pairs independently of lighting and post processing', () => {
  const before = stripe(buildCar().artifact()),
    after = stripe(car.artifact())
  assert.ok(Math.abs(before.max - 1.1112955) < 1e-6)
  assert.ok(after.max <= before.max * 0.9)
})
test('A ribbed optical cover replaces opaque flutes. Panel and glass sections follow their actual rails', () => {
  assert.ok(checkSeams(car).pass)
  const part = (id: string) => car.parts.find((p) => p.id === id)!
  for (const side of ['Left', 'Right']) {
    assert.ok(!car.parts.some((p) => p.id.startsWith(side + 'LightFlute')))
    assert.equal(part(side + 'LightCover').mesh.indices.length / 6, 176 * 56)
    const lip = part(side + 'FrontLip').mesh
    for (let j = 0; j < 65; j++) {
      const a = new Vector3().fromArray(lip.positions, 3 * j)
      const b = new Vector3().fromArray(lip.positions, 3 * (j + 65 * 7))
      const c = new Vector3().fromArray(lip.positions, 3 * (j + 65 * 8))
      assert.ok(Math.abs(a.distanceTo(b) * 1000 - Math.SQRT2 * 1.5) < 0.001)
      assert.ok(Math.abs(b.distanceTo(c) * 1000 - 8) < 0.001)
    }
  }
  for (const glass of car.parts.filter((p) => p.role === 'glass')) {
    const cols = glass.mesh.positions.length / 3 / 25
    for (const e of [0, 1]) {
      const seal = part(glass.id + 'Rebate' + e).mesh.positions
      for (let i = 0; i < cols; i++) {
        const point = (row: number) => new Vector3().fromArray(seal, 3 * (row * cols + i))
        const web = point(1).lerp(point(2), 0.5)
        const edge = new Vector3().fromArray(glass.mesh.positions, 3 * (24 * e * cols + i))
        assert.ok(Math.abs(web.distanceTo(edge) * 1000 - 3) < 0.001)
        assert.ok(Math.abs(point(5).distanceTo(point(6)) * 1000 - 4) < 0.001)
      }
    }
  }
})
for (const state of [base, edited])
  test('Wheel seat and contact, wide=' + state.wideRim, () => {
    const assembly = state.wideRim ? buildV4(state) : car
    const rim = state.wideRim ? 215.9 : 203.2
    for (const tire of assembly.parts.filter((p) => p.id.endsWith('Tire'))) {
      const at = (id: string) => {
        const part = assembly.parts.find((p) => p.id === id)!
        return Array.from({ length: part.mesh.positions.length / 3 }, (_, i) =>
          new Vector3()
            .fromArray(part.mesh.positions, i * 3)
            .applyMatrix4(part.local)
            .multiplyScalar(1000),
        )
      }
      const points = at(tire.id),
        seat = at(tire.id.replace(/Tire$/, 'Wheel'))
      for (let i = 0; i < 192; i++) {
        const angle = (i * Math.PI) / 96
        const min = Math.min(...points.map((p) => 326 + p.y * Math.cos(angle) - p.z * Math.sin(angle)))
        assert.ok(Math.abs(min) <= 0.2)
        if (i % 8 === 0) {
          const a = points.find(
            (p) =>
              Math.abs(Math.abs(p.x) - 87) < 0.01 &&
              Math.abs(p.y * Math.cos(angle) + p.z * Math.sin(angle) - rim - 7) < 0.01,
          )
          assert.ok(a && seat.some((p) => p.distanceTo(a) < 0.2))
        }
      }
    }
  })
