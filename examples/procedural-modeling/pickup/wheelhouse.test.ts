import test from 'node:test'
import assert from 'node:assert/strict'
import { Ray, Vector3 } from 'three'
import { assemble } from './assembly'
import { bedSides, wheelTubs } from './structure'
import { liner } from './tail'
import { defaults, presets } from './parameters'

test('load-box panels clear the rolling envelope across the width of a large tyre in a deep bed', (t) => {
  const model = assemble([bedSides, wheelTubs, liner])
  t.after(model.dispose)
  const sample = [
    ...presets.map((p) => p.values),
    {
      ...defaults,
      tire: 880,
      tread: 315,
      hoodHeight: 685,
      archGap: 55,
      bodyHeight: 790,
      clearance: 195,
      shoulder: -30,
      bedDepth: 595,
      bedLength: 1450,
    },
    { ...defaults, tire: 860, tread: 235, flare: 30, clearance: 195, bedDepth: 595 },
  ]
  const ray = new Ray(new Vector3(), new Vector3(0, 1, 0))
  const hit = new Vector3(),
    a = new Vector3(),
    b = new Vector3(),
    c = new Vector3()
  let worst = Infinity,
    name = '',
    count = 0
  for (const next of sample)
    for (const preview of [false, true]) {
      const { dimensions: d, artifact } = model.evaluate(next, preview)
      for (const i of artifact.instances) {
        if (i.id.endsWith('L')) continue
        const { positions, indices } = i.mesh
        for (let j = 0; j < indices.length; j += 3) {
          a.fromArray(positions, 3 * indices[j])
          b.fromArray(positions, 3 * indices[j + 1])
          c.fromArray(positions, 3 * indices[j + 2])
          if (Math.max(a.x, b.x, c.x) * 1000 < d.track - d.tread / 2) continue
          for (let k = -13; k <= 13; k++) {
            const z = (d.radius * k) / 14
            const local = (d.rear + z) / 1000 - i.matrix[11]
            if (local < Math.min(a.z, b.z, c.z) || local > Math.max(a.z, b.z, c.z)) continue
            const tyre = d.radius + Math.sqrt(d.radius ** 2 - z ** 2)
            for (let col = -6; col <= 6; col++) {
              const x = d.track + (d.tread * col) / 13
              ray.origin.set(x / 1000, d.radius / 1000, local)
              if (!ray.intersectTriangle(a, b, c, false, hit)) continue
              count++
              const gap = hit.y * 1000 - tyre
              if (gap < worst) {
                worst = gap
                name = i.id
              }
            }
          }
        }
      }
    }
  t.diagnostic(JSON.stringify({ intersections: count, worst, name }))
  assert.ok(count > 75)
  assert.ok(worst >= 0, 'Tyre intersection in ' + name + ' by ' + -worst + ' mm')
})
