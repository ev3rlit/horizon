import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 } from 'three'
import { cabin } from './cabin'
import { collider, nearest } from './clearance'
import { fenders } from './fender'
import { flank } from './flank'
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

function rail(assembly: Car, id: string, u: number, axis = 0) {
  const part = assembly.parts.find((p) => p.id === id)!
  const { positions, normals, uvs } = part.mesh
  const samples = new Map<number, { point: Vector3; normal: Vector3 }>()
  for (let i = 0; i < positions.length / 3; i++) {
    if (uvs![2 * i + axis] !== u) continue
    const point = new Vector3().fromArray(positions, 3 * i).applyMatrix4(part.local)
    const normal = new Vector3().fromArray(normals!, 3 * i).transformDirection(part.local)
    const v = uvs![2 * i + 1 - axis]
    const previous = samples.get(v)
    if (previous) {
      assert.deepEqual(point, previous.point)
      assert.deepEqual(normal, previous.normal)
    }
    samples.set(v, { point, normal })
  }
  return samples
}

test('Both sides of both quarter panels meet all 17 wing vertices with aligned normals', () => {
  // The front-left flare must preserve its inboard join, too. Read transforms
  // on the actual parts because the opposite wing uses a reflected prototype.
  for (const flare of [0, 12]) {
    const assembly = new Car({ ...base, flare })
    cabin(assembly)
    fenders(assembly, assembly.state)
    for (const [side, s] of [
      ['Left', -1],
      ['Right', 1],
    ] as const)
      for (const [end, e] of [
        ['Front', 1],
        ['Rear', -1],
      ] as const) {
        const quarter = rail(assembly, side + 'Body' + end + 'Quarter', s * e < 0 ? 0 : 1)
        const wing = rail(assembly, side + end + 'Fender', e > 0 ? 0 : 1)
        assert.equal(quarter.size, 17)
        assert.equal(wing.size, 17)
        for (const [v, a] of quarter) {
          const b = wing.get(v)!
          const error = a.point.distanceTo(b.point) * 1000
          const degrees = (a.normal.angleTo(b.normal) * 180) / Math.PI
          const at = side + end + '[' + v + '] flare ' + flare + ' mm'
          assert.ok(error < 0.001, at + ' position error ' + error + ' mm')
          assert.ok(degrees <= 0.25, at + ' normal error ' + degrees + ' degrees')
        }
      }
  }
})
test('The C-post pressing joins both windows, the wing, shoulder and deck without open corners', () => {
  const car = new Car(base)
  cabin(car)
  fenders(car, base)
  flank(car)
  const row = (name: string, end: number, axis = 0) => [...rail(car, name, end, axis).values()]
  type Row = ReturnType<typeof row>
  function shared(a: Row, b: Row, count: number, smooth = false) {
    assert.equal(a.length, count)
    assert.equal(b.length, count)
    for (const { point, normal } of a) {
      const matched = b.filter((p) => point.distanceTo(p.point) < 1e-7)
      assert.equal(matched.length, 1, 'unpaired edge at ' + point.toArray())
      if (smooth) assert.ok(normal.angleTo(matched[0].normal) < 1e-5)
    }
  }
  for (const [side, s] of [
    ['Left', -1],
    ['Right', 1],
  ] as const) {
    const sail = 'TopSail' + s,
      fold = 'TopSailReturn' + s
    const left = s < 0 ? 0 : 1
    shared(row(sail, left), row(side + 'BodyQuarter', 1 - left), 25)
    shared(row(sail, 1 - left), row('TopRearGlass', left), 25)
    shared(row(sail, 0, 1), row(fold, 0, 1), 53, true)
    shared(row(sail, 1, 1), row('TopSailHeader' + s, 0, 1), 53)
    shared(row(fold, left), row('TopBacklightReturn', 1 - left), 25)
    shared(row(fold, 1 - left), row(side + 'BodyQuarterReturn', left), 25)
    const corner = row(side + 'Tail', 1, 1)
    const wing = row(side + 'RearFender', 1, 1).filter((p) => p.point.z < -1.3 && p.point.z > -1.59)
    assert.equal(corner.length, 29)
    assert.equal(wing.length, 24)
    shared(row(fold, 1, 1), [...wing, ...corner], 53)
  }
})
test('Door hardware and jambs clear the neighbouring exterior skins', () => {
  for (const side of ['Left', 'Right']) {
    const surface = (name: string) =>
      collider(
        car.parts.find((p) => p.id === side + name)!,
        undefined,
        false,
      )
    for (const i of [0, 1]) {
      const quarter = surface(i ? 'BodyFrontQuarter' : 'BodyRearQuarter')
      const door = surface('DoorSkin')
      const front = surface('BodyFrontQuarter')
      for (const [skin, name] of [
        [quarter, 'BodyJamb' + i],
        [door, 'DoorReturn' + i],
        [door, 'DoorHingeLeaf' + i],
        [front, 'BodyHinge' + i],
      ] as const) {
        assert.equal(nearest(skin, surface(name), 1), undefined, side + name)
      }
    }
  }
})

test('Painted windshield posts roll past both glass corners with a closed, oriented cap', () => {
  for (const [glass, radius] of [
    ['TopScreen', 26],
    ['TopRearGlass', 29],
  ] as const) {
    const pane = mesh(glass)
    const points = (side: number, v: number) => {
      const u = side > 0 === (glass === 'TopScreen') ? 0 : 1
      const i = Array.from({ length: pane.positions.length / 3 }, (_, i) => i).find(
        (i) => pane.uvs![2 * i] === u && Math.abs(pane.uvs![2 * i + 1] - v) < 1e-6,
      )!
      return new Vector3().fromArray(pane.positions, 3 * i)
    }
    for (const side of [-1, 1]) {
      const { positions, normals, uvs, indices } = mesh(glass + 'Pillar' + side)
      const vertex = (i: number) => new Vector3().fromArray(positions, i * 3)
      const normal = (i: number) => new Vector3().fromArray(normals!, i * 3)
      for (const end of [0, 1]) {
        const center = points(side, end)
        const outward = center
          .clone()
          .sub(points(side, end ? 23 / 24 : 1 / 24))
          .normalize()
        const depths = Array.from(
          { length: positions.length / 3 },
          (_, i) => vertex(i).sub(center).dot(outward) * 1000,
        )
        const extent = Math.max(...depths)
        assert.ok(extent > radius * 0.5 && extent < radius * 0.55)
        assert.ok(normal(depths.indexOf(extent)).dot(outward) > 0.999)
      }
      // Weld by position for topology only. The disk and the sweep have
      // separate UV charts at the shared rim.
      const edges = new Map<string, number>()
      for (let i = 0; i < indices.length; i += 3) {
        const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]]
        const face = vertex(b)
          .sub(vertex(a))
          .cross(vertex(c).sub(vertex(a)))
        assert.ok(face.dot(normal(a)) > 0)
        const uv = (i: number, k: number) => uvs![2 * i + k] - uvs![2 * a + k]
        assert.ok(Math.abs(uv(b, 0) * uv(c, 1) - uv(b, 1) * uv(c, 0)) > 1e-12)
        for (const [l, r] of [
          [a, b],
          [b, c],
          [c, a],
        ]) {
          const key = [vertex(l).toArray().join(','), vertex(r).toArray().join(',')].sort().join('/')
          edges.set(key, (edges.get(key) ?? 0) + 1)
        }
      }
      assert.ok([...edges.values()].every((n) => n === 2))
    }
  }
})
