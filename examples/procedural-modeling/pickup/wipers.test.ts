import test from 'node:test'
import assert from 'node:assert/strict'
import { Triangle, Vector3 } from 'three'
import { assemble } from './assembly'
import { canopy } from './cab'
import { wipers } from './fittings'
import { defaults } from './parameters'

test('both wiper lips follow the installed windscreen when its angle and crown change', (t) => {
  const model = assemble([canopy, wipers])
  t.after(model.dispose)
  let worst = 0,
    count = 0
  const triangle = new Triangle(),
    nearest = new Vector3()
  for (const rake of [30, 42, 50])
    for (const [bodyWidth, roofRise, crown] of [
      [1780, 515, 12],
      [1880, 585, 32],
      [2020, 675, 60],
    ])
      for (const preview of [false, true]) {
        const { artifact } = model.evaluate({ ...defaults, rake, bodyWidth, roofRise, crown }, preview)
        const glass = artifact.instances.find((i) => i.id === 'canopy_glass')!.mesh
        const blade = artifact.instances.find((i) => i.id === 'wiper_rubber')!.mesh
        const segments = preview ? 5 : 8
        for (const base of [0, blade.positions.length / 6])
          for (let i = 0; i <= 18; i++) {
            const center = new Vector3()
            for (let k = 0; k < segments; k++)
              center.add(new Vector3().fromArray(blade.positions, (base + i * (segments + 1) + k) * 3))
            center.multiplyScalar(1 / segments)
            let gap = Infinity
            for (let j = 0; j < glass.indices.length; j += 3) {
              const v = glass.positions,
                k = glass.indices
              triangle.a.fromArray(v, k[j] * 3)
              triangle.b.fromArray(v, k[j + 1] * 3)
              triangle.c.fromArray(v, k[j + 2] * 3)
              triangle.closestPointToPoint(center, nearest)
              gap = Math.min(gap, nearest.distanceTo(center) * 1000 - 4)
            }
            worst = Math.max(worst, Math.abs(gap))
            count++
          }
      }
  t.diagnostic(JSON.stringify({ sections: count, worstMm: worst }))
  assert.ok(worst < 1.5)
})
