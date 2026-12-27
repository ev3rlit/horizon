import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 } from 'three'
import { Car, base } from './parts'
import { collider, nearest } from './clearance'
import { endRail, nose } from './nose'

const car = new Car(base)
nose(car)
function edge(id: string, axis: 0 | 1, end: 0 | 1) {
  const { mesh } = car.parts.find((p) => p.id === id)!
  const vertices = []
  for (let i = 0; i < mesh.positions.length / 3; i++) {
    if (mesh.uvs![2 * i + axis] !== end) continue
    vertices.push({
      p: new Vector3().fromArray(mesh.positions, 3 * i).multiplyScalar(1000),
      n: new Vector3().fromArray(mesh.normals!, 3 * i),
    })
  }
  return vertices
}
type Edge = ReturnType<typeof edge>
function paired(a: Edge, b: Edge) {
  assert.ok(a.length > 1)
  assert.equal(a.length, b.length)
  let worst = 0
  for (let i = 0; i < a.length; i++) {
    const mm = a[i].p.distanceTo(b[i].p)
    assert.ok(mm < 0.001, 'open edge at ' + i + ' by ' + mm + ' mm')
    worst = Math.max(worst, (a[i].n.angleTo(b[i].n) * 180) / Math.PI)
  }
  return worst
}
test('Both corner rails match the final apron, lamp seat and crown vertices in millimetres', () => {
  for (const side of [-1, 1]) {
    const fairing = edge('FrontFairing' + side, 1, 1)
    if (side < 0) fairing.reverse()
    const front = [
      ...edge('FrontValance', 0, side > 0 ? 0 : 1),
      ...fairing.slice(1, 49),
      ...edge('BonnetWrap' + side, 0, side > 0 ? 1 : 0)
        .reverse()
        .slice(1),
    ]
    const rear = [
      ...edge('RearApron', 0, side > 0 ? 1 : 0),
      ...edge('RearBoot', 0, side > 0 ? 1 : 0).slice(1),
      ...edge('RearDeckReturn', 0, side > 0 ? 0 : 1)
        .reverse()
        .slice(1),
    ]
    for (const end of [-1, 1]) {
      const rail = end > 0 ? front : rear
      assert.equal(rail.length, 97)
      for (const [index, { p }] of rail.entries()) {
        const [x, y, z] = endRail(end, index / 96)
        assert.ok(p.distanceTo(new Vector3(side * x, y, z)) < 0.001)
      }
    }
  }
})
test('Transverse sections share the face tangent at both corner seams', () => {
  for (const end of [-1, 1]) {
    const sheet = end > 0 ? edge('FrontFairing1', 1, 1).slice(0, 49) : edge('RearBoot', 0, 1)
    for (const [index, { n }] of sheet.entries()) {
      const u = 0.25 + index / 96
      const sample = (s: number) => new Vector3(...endRail(end, u, s))
      const tangent = sample(1.0001).sub(sample(0.9999))
      assert.ok(tangent.x > 0)
      const deviation = Math.abs((n.angleTo(tangent) * 180) / Math.PI - 90)
      assert.ok(deviation <= 0.25, 'cross-car tangent mismatch of ' + deviation + ' degrees')
    }
  }
})
test('Six submitted bonnet, lamp and tail boundaries have aligned normals at all matching vertices', () => {
  const panel = edge('BonnetPanel', 1, 1)
  const header = edge('FrontHeader', 1, 0)
  const left = edge('BonnetWrap-1', 1, 1),
    right = edge('BonnetWrap1', 1, 1)
  const angles = [
    paired(panel, [...edge('BonnetWrap-1', 1, 0), ...edge('BonnetWrap1', 1, 0).slice(1)]),
    paired(header, [...left.slice(26), ...right.slice(1, 35)]),
    paired(left.slice(0, 27), edge('FrontFairing-1', 1, 1).slice(74, 101).reverse()),
    paired(right.slice(34), edge('FrontFairing1', 1, 1).slice(48, 75).reverse()),
    paired(edge('RearDeckReturn', 1, 1).reverse(), edge('RearBoot', 1, 1)),
    paired(edge('RearBoot', 1, 0), edge('RearApron', 1, 1)),
  ]
  for (const angle of angles) assert.ok(angle <= 0.25, 'edge normal mismatch of ' + angle + ' degrees')
})

function sheet(id: string) {
  return collider(
    car.parts.find((p) => p.id === id)!,
    undefined,
    false,
  )
}
test('Both exhausts contact their silencers, floor and apron hangers above the clearance plane', () => {
  for (const side of [-1, 1]) {
    const pipe = sheet('RearExhaust' + side)
    assert.ok(pipe.box.min.y >= 160)
    const mounts = [
      sheet('BonnetFloor'),
      sheet('RearSilencer' + side),
      pipe,
      sheet('RearCollar' + side),
      sheet('RearHanger' + side),
      sheet('RearApron'),
    ]
    for (let i = 1; i < mounts.length; i++) {
      const a = mounts[i - 1],
        b = mounts[i]
      assert.ok(nearest(a, b, 0.05), a.id + ' disconnected from ' + b.id)
    }
  }
})

test('The four grille returns meet at every corner station', () => {
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      const jamb = edge('FrontJamb' + side, 1, end < 0 ? 0 : 1)
      const reveal = edge('FrontReveal' + end, 0, end * side < 0 ? 0 : 1)
      paired(side < 0 ? jamb.reverse() : jamb, reveal)
    }
  }
})
test('The rolled grille clears both lamp apertures and the curved bumpers are mounted', () => {
  const bar = sheet('FrontCrossbar')
  const valance = sheet('FrontValance')
  for (const side of [-1, 1]) {
    for (const p of bar.points) {
      assert.ok(Math.hypot(p.x - 425 * side, p.y - 406) >= 80)
      assert.ok(Math.hypot(p.x - 618 * side, p.y - 591) >= 153)
    }
    const bumper = sheet('FrontOverrider' + side)
    assert.ok(nearest(bumper, valance, 0.05))
    assert.ok(nearest(bumper, sheet('FrontInsert' + side), 0.05))
    assert.ok(nearest(sheet('FrontGasket' + side), sheet('FrontFairing' + side), 0.05))
    const bracket = sheet('FrontFogStay' + side)
    assert.ok(nearest(bracket, bar, 0.05))
    assert.ok(nearest(bracket, sheet((side < 0 ? 'Left' : 'Right') + 'FogMount'), 0.05))
  }
})

test('Both fog-pocket shoulders limit the fold across each tessellated quad', () => {
  for (const side of [-1, 1]) {
    const { triangles } = sheet('FrontFairing' + side)
    const folds: number[] = []
    for (let i = 0; i < triangles.length; i += 2) {
      const a = triangles[i],
        b = triangles[i + 1]
      const p = a.getMidpoint(new Vector3())
      if (Math.hypot(p.x - side * 425, p.y - 406) > 135) continue
      const angle = a.getNormal(new Vector3()).angleTo(b.getNormal(new Vector3()))
      folds.push((angle * 180) / Math.PI)
    }
    folds.sort((a, b) => a - b)
    assert.ok(folds.length > 0)
    assert.ok(folds[Math.ceil(0.95 * folds.length) - 1] < 20)
    assert.ok(folds.at(-1)! < 60)
  }
})
