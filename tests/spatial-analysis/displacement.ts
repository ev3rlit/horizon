import assert from 'node:assert/strict'
import { planeMesh, sphereMesh } from '@everlight/rendering/host'
import { displaceMaterialMesh, compileMaterialVisibility } from '@everlight/rendering/material'

type Mesh = Parameters<typeof displaceMaterialMesh>[0]
type Vector = [number, number, number]
function trace(mesh: Mesh) {
  const triples = (data: ArrayLike<number>) =>
    Array.from({ length: data.length / 3 }, (_, i): Vector => [
      data[3 * i],
      data[3 * i + 1],
      data[3 * i + 2],
    ])
  const visible = compileMaterialVisibility([
    {
      id: mesh.id,
      centerM: [0, 0, 0],
      shape: { kind: 'mesh', positionsM: triples(mesh.positions), triangles: triples(mesh.indices) },
    },
  ])
  return (origin: Vector, direction: Vector) => Boolean(visible(origin, direction, 4))
}

// One independent CPU specimen. The silhouette is sampled on pixel centres away from triangle edges.
export function displacementFixture() {
  const flat = planeMesh('ridge', { width: 2, depth: 2, segments: 8 })
  const height = Float32Array.from(
    { length: flat.positions.length / 3 },
    (_, i) => 1 - Math.abs(flat.positions[3 * i]),
  )
  const raised = displaceMaterialMesh(flat, height, 0.5, 0)
  const before = trace(flat),
    after = trace(raised)
  let ridgePixels = 0
  for (let j = 0; j < 16; j++)
    for (let i = 0; i < 16; i++) {
      const eye: Vector = [-2, (j + 0.5) / 16, (i + 0.5) / 8 - 1]
      assert.equal(before(eye, [1, 0, 0]), false)
      const blocked = after(eye, [1, 0, 0])
      assert.equal(blocked, j < 8)
      if (blocked) ridgePixels++
    }
  const receiver: Vector = [-0.8, 0.12, 0.02]
  assert.equal(before(receiver, [1, 0.15, 0]), false)
  assert.equal(after(receiver, [1, 0.15, 0]), true)
  assert.equal(after(receiver, [1, 0.6, 0]), false)

  const ball = sphereMesh('ball', { radius: 0.5, segments: 24 })
  const expanded = displaceMaterialMesh(
    ball,
    new Float32Array(ball.positions.length / 3).fill(1),
    0.125,
    0,
  )
  const counts = []
  for (const mesh of [ball, expanded]) {
    const hit = trace(mesh)
    let count = 0
    const radius = mesh === ball ? 0.5 : 0.625
    for (let i = 0; i < 32; i++)
      for (let j = 0; j < 32; j++) {
        const x = (i + 0.5) / 16 - 1,
          y = (j + 0.5) / 16 - 1
        const occupied = hit([x, y, 2], [0, 0, -1])
        if (occupied) count++
        // A polygonal sphere is inscribed. Only check pixels clear of its tessellation band.
        if (Math.hypot(x, y) < radius - 0.03) assert.ok(occupied)
        if (Math.hypot(x, y) > radius) assert.ok(!occupied)
      }
    counts.push(count)
    assert.equal(hit([0.56, 0.01, 1], [0, 0, -1]), mesh === expanded)
  }
  assert.ok(counts[1] > counts[0])
  return {
    method: 'CPU triangle visibility',
    ridgePixels: [0, ridgePixels],
    grazingOcclusion: [false, true],
    spherePixels: counts,
  }
}
