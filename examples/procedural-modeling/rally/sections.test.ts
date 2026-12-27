import assert from 'node:assert/strict'
import test from 'node:test'
import { stitchBed } from './interior'
import { Vector3, Ray } from 'three'
import { buildV4, buildCar } from './car'
import { compareSections } from './sections'
import { checkSeams } from './seams'
import { base, edited } from './parts'

const car = buildV4()
test('C-42 tests the same five adjacent pairs independently of lighting and post processing', () => {
  const { original, candidate, refined, cuts } = compareSections(buildCar().artifact(), car.artifact())
  assert.ok(Math.abs(original.max - 1.1112955) < 1e-6)
  assert.ok(candidate.max <= original.max * 0.9)
  assert.ok(candidate.max < refined.max)
  for (const cut of cuts) {
    assert.ok(cut.candidate.samples.length > 100)
    assert.ok(cut.candidate.inflections.length <= cut.original.inflections.length)
    for (const [j, p] of cut.candidate.samples.entries()) {
      assert.equal(p.mm, j + 1)
      assert.ok(Number.isFinite(p.curvature) && Number.isFinite(p.delta))
    }
  }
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

test('All stitch ends and midpoints meet the actual upholstery without full burial', () => {
  let samples = 0
  for (const side of ['Left', 'Right'])
    for (const back of [true, false]) {
      const id = 'Seat' + side + (back ? 'Back' : '')
      const loops = car.parts.find((p) => p.id === id + 'Stitches')!
      const axis = back ? 2 : 1
      const n = back ? 72 : 55
      const beds = new Map<string, ReturnType<typeof stitchBed>>()
      for (let i = 0; i < n * 2; i++) {
        const sign = i < n ? -1 : 1
        const panel = id + (back ? (i % n >= 58 ? 'HeadPad' : 'Wing' + sign) : 'Cheek' + sign)
        if (!beds.has(panel)) beds.set(panel, stitchBed(car, panel, loops.local, axis))
        const points = Array.from({ length: 24 }, (_, v) =>
          new Vector3().fromArray(loops.mesh.positions, (24 * i + v) * 3).multiplyScalar(1000),
        )
        points.sort((a, b) => a.getComponent(3 - axis) - b.getComponent(3 - axis))
        const center = (start: number) =>
          points
            .slice(start, start + 12)
            .reduce((v, w) => v.add(w), new Vector3())
            .multiplyScalar(1 / 12)
        const a = center(0),
          b = center(12)
        for (const p of [a, b, a.clone().lerp(b, 0.5)]) {
          const d = p.getComponent(axis) - beds.get(panel)!(p.toArray())
          assert.ok(d >= -0.5 && d <= 0.1, panel + ' ' + i + ' ' + d)
          samples++
        }
      }
    }
  assert.equal(samples, 1524)
})

test('Each main lamp admits 73 rays through one pane to a reflector or bulb', () => {
  for (const [prefix, sign] of [
    ['LeftLight', -1],
    ['RightLight', 1],
  ] as const) {
    const elements = car.parts.filter((p) => p.id.startsWith(prefix))
    for (let j = 0; j < 73; j++) {
      const a = (j * Math.PI) / 12,
        r = j ? [65, 100, 120][Math.floor((j - 1) / 24)] : 0
      const ray = new Ray(
        new Vector3(sign * 618 + r * Math.cos(a), 591 + r * Math.sin(a), 2100).multiplyScalar(0.001),
        new Vector3(0, 0, -1),
      )
      const hits = elements
        .flatMap(({ mesh, local, id }) => {
          const test = ray.clone().applyMatrix4(local.clone().invert())
          const hit = new Vector3(),
            v = [new Vector3(), new Vector3(), new Vector3()]
          let min = Infinity
          for (let i = 0; i < mesh.indices.length; i += 3) {
            for (let q = 0; q < 3; q++) v[q].fromArray(mesh.positions, 3 * mesh.indices[i + q])
            if (test.intersectTriangle(v[0], v[1], v[2], false, hit))
              min = Math.min(min, ray.origin.distanceTo(hit.applyMatrix4(local)))
          }
          return Number.isFinite(min) ? [{ id: id.slice(prefix.length), min }] : []
        })
        .sort((a, b) => a.min - b.min)
        .map((h) => h.id)
      assert.ok(
        hits[0] === 'Cover' && ['Bowl', 'Reflector', 'Bulb'].includes(hits[1]),
        prefix + ' ray ' + j + ' ' + hits.join(' '),
      )
    }
  }
})
