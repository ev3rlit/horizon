// Offline verification of the screen-error calibration. Run after repacking
// the scan library. Sample both surfaces: a one-sided test misses new spikes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Triangle, Vector3, Box3 } from 'three'
import { readCrags } from '../../../src/three/crags.ts'
import { cragErrors } from '../../../src/three/crag-lod.ts'

function surface(geometry) {
  const pos = geometry.getAttribute('position')
  const index = geometry.index.array
  const points = Array.from({ length: pos.count }, (_, i) => new Vector3().fromBufferAttribute(pos, i))
  const samples = [...new Map(points.map((v) => [v.toArray().join(','), v])).values()]
  const faces = []
  for (let i = 0; i < index.length; i += 3) {
    const vertices = [points[index[i]], points[index[i + 1]], points[index[i + 2]]]
    const tri = new Triangle(...vertices)
    if (!tri.getArea()) continue
    faces.push({ box: new Box3().setFromPoints(vertices), tri })
    samples.push(tri.getMidpoint(new Vector3()))
  }
  return { samples, faces }
}
function percentile({ samples }, { faces }) {
  const closest = new Vector3()
  const squared = samples.map((p) => {
    let distance = Infinity
    for (const {
      box: { min, max },
      tri,
    } of faces) {
      const x = Math.max(0, p.x - max.x, min.x - p.x)
      const y = Math.max(0, p.y - max.y, min.y - p.y)
      const z = Math.max(0, p.z - max.z, min.z - p.z)
      if (x * x + y * y + z * z >= distance) continue
      tri.closestPointToPoint(p, closest)
      distance = Math.min(distance, p.distanceToSquared(closest))
      if (distance === 0) break
    }
    return distance
  })
  squared.sort((a, b) => a - b)
  return Math.sqrt(squared[Math.ceil(samples.length * 0.95) - 1])
}

const { shapes, variants } = readCrags(
  Uint8Array.from(readFileSync('examples/studio/assets/alpine/crags.bin')).buffer,
)
const worst = cragErrors.slice(0, -1).map(() => 0)
for (let i = 0; i < variants; i++) {
  const reference = surface(shapes[i + variants * worst.length])
  for (let t = 0; t < worst.length; t++) {
    const lower = surface(shapes[i + variants * t])
    worst[t] = Math.max(worst[t], percentile(reference, lower), percentile(lower, reference))
  }
}
for (const shape of shapes) shape.dispose()
console.log({ variants, worst, bounds: cragErrors.slice(0, -1) })
for (const [tier, value] of worst.entries())
  assert.ok(value <= cragErrors[tier], 'recalibrate tier ' + tier)
