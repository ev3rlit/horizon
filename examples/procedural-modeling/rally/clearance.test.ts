import assert from 'node:assert/strict'
import test from 'node:test'
import { Triangle, Vector3 } from 'three'
import { base, edited, Car, type V, joints } from './parts'
import { buildCar } from './car'
import { checkClearance, collider, inSheet, nearest } from './clearance'

test('Closed shells detect containment even when no surface is inside the search radius', () => {
  const car = new Car(base)
  const group = car.group('Test')
  group.box('Outer', 'body', [0, 0, 0], [200, 200, 200])
  group.box('Inner', 'body', [0, 0, 0], [100, 100, 100])
  group.box('Outside', 'body', [153, 0, 0], [100, 100, 100])
  const [outer, inner, outside] = car.parts.map((part) => collider(part))
  for (const [a, b] of [
    [inner, outer],
    [outer, inner],
  ]) {
    const intersection = nearest(a, b, 1)!
    assert.equal(intersection.mm, 0)
    assert.equal(intersection.penetration, true)
    assert.ok(intersection.from.every(Number.isFinite))
  }
  assert.equal(nearest(outer, outside, 2), undefined)
  const gap = nearest(outer, outside, 4)!
  assert.ok(Math.abs(gap.mm - 3) < 1e-4)
  assert.equal(gap.penetration, false)
})

test('An open sheet forbids intrusion 0.1 mm behind its normal, within its assigned thickness', () => {
  const face = new Triangle(new Vector3(), new Vector3(10, 0, 0), new Vector3(0, 10, 0))
  assert.equal(inSheet(face, new Vector3(2, 2, -0.1), 0.2), true)
  assert.equal(inSheet(face, new Vector3(2, 2, 0.1), 0.2), false)
  assert.equal(inSheet(face, new Vector3(2, 2, -0.3), 0.2), false)
  assert.equal(inSheet(face, new Vector3(7, 7, -0.1), 0.2), false)
  const car = new Car(base)
  const group = car.group('Test')
  group.surface('Panel', 'body', (u, v) => [10 * u, 10 * v, 0], 2, 2)
  const sheet = collider(car.parts[0], undefined, false, 0.2)
  const sign = sheet.triangles[0].getNormal(new Vector3()).z
  for (const side of [-1, 1]) {
    group.surface('Foil' + side, 'steel', (u, v) => [2 + u, 2 + v, side * 0.1 * sign], 2, 2)
    const foil = collider(car.parts.at(-1)!, undefined, false)
    assert.equal(nearest(foil, sheet, 0.03)?.penetration, side < 0 ? true : undefined)
  }
})

for (const s of [base, edited])
  test(
    'Complete steering, stroke, roll and door grid for ' + (s.wideRim ? 'edited' : 'stock') + ' wheels',
    () => {
      const report = checkClearance(buildCar(s))
      const { front, rear, door } = report.counts
      assert.deepEqual({ front, rear, door }, { front: 240, rear: 48, door: 54 })
      assert.deepEqual(report.failures.slice(0, 3), [])
      assert.equal(report.passed, true)
    },
  )

test('A door that touches a post only at 32.5° on the grid triggers midpoint refinement', () => {
  const car = buildCar()
  const center: V = [-770, 1510, -450]
  const moving = car.group('LeftDoor', 'door-1')
  moving.box('Probe', 'body', center, [12, 12, 12])
  const frame = joints({ ...base, door: 32.5 }).get('door-1')!
  const post = new Vector3(...center).multiplyScalar(0.001).applyMatrix4(frame).multiplyScalar(1000)
  car.group('LeftBody').box('Post', 'body', post.toArray(), [12, 12, 12])
  const report = checkClearance(car)
  assert.equal(report.passed, false)
  assert.ok(report.counts.additional > 0)
  const grid = report.failures.filter((row) => row.pose.degrees! % 2.5 === 0)
  assert.equal(grid.length, 1)
  const hit = grid[0]
  assert.equal(hit.pose.degrees, 32.5)
  assert.deepEqual([hit.a, hit.b], ['LeftDoorProbe', 'LeftBodyPost'])
  assert.equal(hit.penetration, true)
  assert.equal(hit.mm, 0)
  assert.equal(hit.required, 1)
  assert.ok([...hit.from, ...hit.to].every(Number.isFinite))
  assert.ok(report.failures.some((row) => row.pose.degrees! % 2.5 !== 0))
})
test('A single bent liner vertex and an outward caliper corner defeat their nominal dimensions', () => {
  const car = buildCar()
  function bend(id: string, focus: V, k: number, delta: number) {
    const part = car.parts.find((x) => x.id === id)!
    const positions = part.mesh.positions.slice()
    let best = Infinity,
      key = -1
    for (let i = 0; i < positions.length; i += 3) {
      const d = focus.reduce((r, x, j) => r + (x - positions[i + j] * 1000) ** 2, 0)
      if (d < best) {
        best = d
        key = i
      }
    }
    positions[key + k] += delta
    part.mesh = { ...part.mesh, positions }
  }
  bend('LeftRearReturn', [-770, 700, -1210], 1, -0.045)
  bend('RightRearBrakeBridge', [0, 0, -5.5], 2, -0.021)
  const { failures } = checkClearance(car, 0)
  assert.ok(
    failures.some(
      (f) =>
        f.a === 'LeftRearTire' &&
        f.b === 'LeftRearReturn' &&
        f.pose.travel === 30 &&
        f.required === 5 &&
        f.penetration,
    ),
  )
  assert.ok(
    failures.some(
      (f) =>
        f.a === 'RightRearWheel' && f.b === 'RightRearBrakeBridge' && f.required === 2 && f.penetration,
    ),
  )
})
