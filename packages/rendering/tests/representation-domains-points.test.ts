import { test } from 'node:test'
import assert from 'node:assert/strict'
import { points, statistics, voxel } from '../src/representation/domains'

const origin = [32000, 0, 0] as const
const ray = { origin, direction: [0, 0, -1] as const }
const sample: points.Sample = {
  id: 'leaf',
  sourceId: 'oak',
  center: [-0.0008, 0, -2],
  radius: 0.1,
  color: [0, 1, 0],
}
const surfel: points.Sample = { ...sample, normal: [0, 0, 1], tangent: [1, 0, 0], radii: [0.03, 0.08] }
const source = { origin, stepM: 0.002, spacingM: 0.04, measurementErrorM: 0.003 }
const surface = (samples: points.Sample[]) => points.block({ ...source, samples })

test('R7 quantized scanner samples preserve sample/owner distinction without inferred depth', () => {
  const cloud = surface([sample])
  assert.equal(points.select(cloud, ray)?.id, 'leaf')
  assert.equal(points.select(cloud, ray)?.sample.sourceId, 'oak')
  assert.throws(() => points.surface(cloud, ray))
  assert.deepEqual(points.world(cloud, cloud.samples[0]), [32000, 0, -2])
  assert.ok(Math.abs(cloud.samples[0].center[0] - sample.center[0]) <= 0.001)
  assert.deepEqual(points.decode(points.encode(cloud)), cloud)
  assert.throws(() => surface([sample, sample]))
  assert.throws(() => surface([{ ...sample, normal: [0, 0, 1] }]))
  assert.throws(() => surface([{ ...surfel, tangent: [0, 0, 1] }]))
  assert.throws(() => surface([{ ...sample, center: [1e8, 0, 0] }]))
})

test('R7 foreground surfel support is independent of the search radius and hides no protected gaps', () => {
  const rear = {
    ...surfel,
    id: 'stone',
    sourceId: 'wall',
    color: [1, 0, 0] as const,
    center: [0, 0, -3] as const,
  }
  const cloud = surface([rear, surfel])
  const hit = points.surface(cloud, ray)!
  assert.equal(hit.distance, 2)
  assert.deepEqual(hit.sample.color, [0, 1, 0])
  const gap = { ...ray, origin: [32000.06, 0, 0] as const }
  assert.equal(points.select(cloud, gap)?.id, 'leaf')
  assert.equal(points.surface(cloud, gap), null)
  assert.equal(points.surface(cloud, { origin: [32000, 0, -4], direction: [0, 0, 1] }), null)
  const camera = { position: origin, rotation: [0, 0, 0, 1] as const, near: 0.1, fov: Math.PI / 3 }
  const p = points.project(cloud, { camera, size: [1920, 1080] })
  assert.equal(p[1].px, 960)
  assert.equal(p[1].depth, 2)
})

test('R7 analytic tilted plane has a different depth from a sample centre', () => {
  const disc = {
    ...surfel,
    normal: [Math.SQRT1_2, 0, Math.SQRT1_2] as const,
    tangent: [0, 1, 0] as const,
  }
  const cloud = surface([disc])
  const r = { ...ray, origin: [32000.01, 0, 0] as const }
  assert.equal(points.select(cloud, r)?.distance, 2)
  assert.ok(Math.abs(points.surface(cloud, r)!.distance - 2.01) < 1e-9)
})

test('R7 hierarchical replacement keeps resident preview until both cell sets are complete', () => {
  const samples = Array.from({ length: 15 }, (_, i) => ({
    ...sample,
    id: String(i),
    center: [i, 0, -2] as const,
  }))
  const b = surface(samples)
  const root = points.hierarchy('stand', b, 4)
  const pending = points.cut(root, (id) => id === 'stand' || id.startsWith('stand/0'))
  assert.deepEqual(
    pending.nodes?.map((n) => n.id),
    ['stand'],
  )
  assert.equal(pending.complete, false)
  const done = points.cut(root, () => true)
  assert.equal(done.complete, true)
  assert.deepEqual(
    done.nodes!.flatMap((n) => n.data.samples),
    b.samples,
  )
  assert.deepEqual(points.cut(root, () => false).nodes, null)
  assert.deepEqual(points.hierarchy('stand', surface([...samples].reverse()), 4), root)
})

test('R8 retain native samples across eviction and reject damaged or cross-domain pages', () => {
  const b = points.block({ origin, stepM: 0, samples: [sample, { ...surfel, id: 'other' }] })
  const bytes = points.encode(b)
  const store = new Uint8Array(bytes.length + 3)
  store.set(bytes, 3)
  assert.deepEqual(points.decode(store.subarray(3)), b)
  assert.throws(() => statistics.decode(bytes))
  assert.throws(() => voxel.decode(bytes))
  assert.throws(() => points.decode(bytes.slice(0, -1)))
  bytes[bytes.length - 1] ^= 1
  assert.throws(() => points.decode(bytes))
})
