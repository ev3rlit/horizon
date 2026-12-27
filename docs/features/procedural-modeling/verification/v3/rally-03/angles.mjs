// Run via node --import tsx from the root of either product revision.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { Car, base } from '../../../../../../examples/procedural-modeling/rally/parts.ts'
import { nose } from '../../../../../../examples/procedural-modeling/rally/nose.ts'
import { flank } from '../../../../../../examples/procedural-modeling/rally/flank.ts'
import { collider } from '../../../../../../examples/procedural-modeling/rally/clearance.ts'
const car = new Car(base)
nose(car)
flank(car)
function get(id) {
  const p = car.parts.find((x) => x.id === id)
  assert.ok(p, id)
  return p
}
function edge(id, axis, end) {
  const part = get(id),
    { positions, normals, uvs } = part.mesh,
    vertices = []
  for (let i = 0; i < positions.length / 3; i++) {
    if (uvs[2 * i + axis] !== end) continue
    const p = new Vector3()
      .fromArray(positions, 3 * i)
      .applyMatrix4(part.local)
      .multiplyScalar(1000)
    const n = new Vector3().fromArray(normals, 3 * i).transformDirection(part.local)
    vertices.push({ p, n })
  }
  return vertices
}
const corners = [],
  fog = []
for (const side of [-1, 1]) {
  const lamp = edge('FrontFairing' + side, 1, 1)
  if (side < 0) lamp.reverse()
  for (const end of [1, -1]) {
    const name = (side < 0 ? 'Left' : 'Right') + (end > 0 ? 'Nose' : 'Tail')
    const rim = edge(name, 0, 1)
    const near =
      end > 0
        ? [
            ...lamp.slice(0, 49),
            ...edge('BonnetWrap' + side, 0, side > 0 ? 1 : 0)
              .reverse()
              .slice(1),
          ]
        : [
            ...edge('RearBoot', 0, side > 0 ? 1 : 0),
            ...edge('RearDeckReturn', 0, side > 0 ? 0 : 1)
              .reverse()
              .slice(1),
          ]
    assert.equal(rim.length, 73)
    assert.equal(near.length, 73)
    const mm = rim.map(({ p }, i) => p.distanceTo(near[i].p))
    const degrees = rim.map(({ n }, i) => (n.angleTo(near[i].n) * 180) / Math.PI)
    corners.push({
      name,
      stations: rim.length,
      maxMm: Math.max(...mm),
      maxDegrees: Math.max(...degrees),
      aboveQuarterDegree: degrees.filter((x) => x > 0.25).length,
    })
  }
  const part = 'FrontFairing' + side
  const { triangles } = collider(get(part))
  const degrees = []
  for (let j = 0; j < triangles.length; j += 2) {
    const a = triangles[j],
      b = triangles[j + 1],
      p = a.getMidpoint(new Vector3())
    if (Math.hypot(p.x - side * 425, p.y - 406) <= 135)
      degrees.push((a.getNormal(new Vector3()).angleTo(b.getNormal(new Vector3())) * 180) / Math.PI)
  }
  degrees.sort((a, b) => a - b)
  assert.ok(degrees.length)
  fog.push({
    part,
    cells: degrees.length,
    p95Degrees: degrees[Math.ceil(degrees.length * 0.95) - 1],
    maxDegrees: degrees.at(-1),
  })
}
const build = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
console.log(JSON.stringify({ build, corners, fog }, null, 2))
