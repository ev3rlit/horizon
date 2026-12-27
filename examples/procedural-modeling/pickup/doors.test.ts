import assert from 'node:assert/strict'
import test from 'node:test'
import { Ray, Vector3 } from 'three'
import { assemble, type Pickup } from './assembly'
import { panels } from './body'
import { defaults, presets } from './parameters'

// Cast through the installed triangles, including the seal at the bottom of the gap.
function surface({ artifact }: Pickup, y: number, z: number) {
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    hit = new Vector3()
  const ray = new Ray(new Vector3(1.5, y / 1000, z / 1000), new Vector3(-1, 0, 0))
  let x = -Infinity,
    name = ''
  for (const i of artifact.instances) {
    if (i.matrix[0] !== 1) continue
    const { positions, indices } = i.mesh
    for (let k = 0; k < indices.length; k += 3) {
      a.fromArray(positions, indices[k] * 3)
      b.fromArray(positions, indices[k + 1] * 3)
      c.fromArray(positions, indices[k + 2] * 3)
      if (ray.intersectTriangle(a, b, c, false, hit) && hit.x * 1000 > x) {
        x = hit.x * 1000
        name = i.id
      }
    }
  }
  assert.ok(Number.isFinite(x), 'Open to daylight')
  return { x, name }
}
test('the jamb and sill sit behind the rolled edges of two independent doors', (t) => {
  const model = assemble(panels.filter(({ id }) => ['side', 'frontDoor', 'rearDoor'].includes(id)))
  t.after(model.dispose)
  let min = Infinity
  for (const input of [
    ...presets.map((p) => p.values),
    { ...defaults, hoodLength: 1110, cabLength: 2010, tire: 880, archGap: 155, crown: 60 },
    { ...defaults, cabLength: 2480, crown: 12, hoodLength: 1460, bodyWidth: 1780 },
  ]) {
    for (const preview of [true, false]) {
      const p = model.evaluate(input, preview),
        d = p.dimensions
      const mid = d.cowl + d.cabLength * 0.54
      for (const t of [0.36, 0.44, 0.53]) {
        const y = d.sill + t * d.bodyHeight
        const l = surface(p, y, mid - 15),
          r = surface(p, y, mid + 15),
          joint = surface(p, y, mid)
        const depth = (l.x + r.x) / 2 - joint.x
        assert.ok(depth > 7, 'jamb depth ' + depth + ' mm')
        min = Math.min(min, depth)
        assert.equal(l.name, 'frontDoor_bodyR')
        assert.equal(r.name, 'rearDoor_bodyR')
        assert.match(joint.name, /ink/)
      }
      for (const z of [mid - 295, mid + 295]) {
        assert.match(surface(p, d.sill + 38, z).name, /ink/)
        assert.match(surface(p, d.sill + 63, z).name, /Door_bodyR/)
        assert.match(surface(p, d.sill + 17, z).name, /side_bodyR/)
      }
    }
  }
  t.diagnostic('Shallowest centre seam ' + min + ' mm')
})
