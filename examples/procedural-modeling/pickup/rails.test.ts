import test from 'node:test'
import assert from 'node:assert/strict'
import { Ray, Vector3 } from 'three'
import { assemble, type Pickup } from './assembly'
import { backbone } from './structure'
import { defaults, front, nose, presets } from './parameters'

function section(p: Pickup, id: string, z: number) {
  const r = new Ray(new Vector3(0.443, 0, z / 1000), new Vector3(0, 1, 0))
  const mesh = p.artifact.instances.find((i) => i.id === id)!.mesh
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    at = new Vector3()
  const hits: number[] = []
  for (let j = 0; j < mesh.indices.length; j += 3) {
    a.fromArray(mesh.positions, 3 * mesh.indices[j])
    b.fromArray(mesh.positions, 3 * mesh.indices[j + 1])
    c.fromArray(mesh.positions, 3 * mesh.indices[j + 2])
    if (r.intersectTriangle(a, b, c, false, at)) hits.push(1000 * at.y)
  }
  const surfaces = Array.from(new Set(hits.map((x) => Math.round(x * 1000) / 1000))).sort(
    (a, b) => a - b,
  )
  assert.ok(surfaces.length >= 2, 'Missing cross section ' + id + ' at ' + z)
  return surfaces.slice(0, 2)
}
test('boxed frame rises over both axles, seats each crossmember and keeps the specified centre clearance', (t) => {
  const frame = assemble([backbone])
  t.after(frame.dispose)
  let overlap = Infinity,
    raise = Infinity,
    axle = Infinity
  for (const values of [
    ...presets.map((p) => p.values),
    { ...defaults, clearance: 195, tire: 880, bedLength: 1450 },
    { ...defaults, clearance: 340, tire: 740, bedLength: 2130 },
  ])
    for (const preview of [false, true]) {
      const p = frame.evaluate(values, preview),
        d = p.dimensions
      const rail = (z: number) => section(p, 'frame_liner', z)
      const [center] = rail((front + d.rear) / 2)
      assert.ok(Math.abs(center - d.clearance) < 0.01)
      for (const z of [nose + 215, front + 560, d.cabEnd - 70, d.rear + 555, d.end - 50]) {
        const [a, b] = rail(z),
          [c, e] = section(p, 'frame_dark', z)
        overlap = Math.min(overlap, Math.min(b, e) - Math.max(a, c))
      }
      for (const z of [nose + 168, d.end - 46]) raise = Math.min(raise, rail(z)[0] - center)
      for (const z of [front, d.rear]) axle = Math.min(axle, rail(z)[0] - d.radius - 46)
    }
  t.diagnostic(JSON.stringify({ overlap, raise, axle }))
  assert.ok(overlap > 0 && axle > 0 && raise > 160)
})
