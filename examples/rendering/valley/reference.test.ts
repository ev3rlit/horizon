import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lookAt, type Vec3 } from '@everlight/rendering/host'
import { placement, routeAt, valleyPolicy } from './input'
import { valleyReference, convergeReference, type ReferenceInput } from './reference'

const front = 50100032,
  back = 50100057
const a = placement(front),
  b = placement(back)
const size = valleyPolicy.sizes[0]
function witness(): ReferenceInput {
  return {
    camera: {
      position: [a.x, a.y + 0.35, a.z + 2],
      rotation: [0, 0, 0, 1],
      near: 0.01,
      fov: Math.PI / 2,
    },
    size,
    window: { x: 960, y: 540, width: 2, height: 2 },
  }
}
test('opaque source window independently resolves a real placement against the entire population', () => {
  assert.equal(a.species, 'roof')
  for (const s of valleyPolicy.sizes) {
    const data = { ...witness(), size: s, window: { x: s[0] / 2, y: s[1] / 2, width: 2, height: 2 } }
    const ref = valleyReference(data)
    assert.equal(ref.samples, 64)
    assert.equal(ref.owner.length, 4 * 64)
    assert.ok(ref.owner.every((id) => id === front))
    // Roof extrusion projects its front wall perpendicular to the camera.
    const z = 2 - (a.radius * 0.91) / 2
    assert.ok(ref.depth.every((d) => Math.abs(d - z) < 1e-6))
    for (const pixel of ref.pixels) {
      assert.equal(pixel.id, front)
      assert.equal(pixel.coverage, 1)
      assert.equal(pixel.owners.length, 1)
    }
  }
})
test('reversing source order cannot reverse occlusion, deleting the first owner reveals the next', () => {
  const p: Vec3 = [a.x, a.y + 0.4, a.z]
  const q: Vec3 = [b.x, b.y + 0.4, b.z]
  const from: Vec3 = [p[0] + (p[0] - q[0]) * 0.2, p[1] + (p[1] - q[1]) * 0.2, p[2] + (p[2] - q[2]) * 0.2]
  const data = {
    ...witness(),
    camera: { position: from, rotation: lookAt(from, q), fov: 1, near: 0.1 },
    ids: [front, back],
  }
  const visible = valleyReference(data, 16)
  assert.deepEqual(valleyReference({ ...data, ids: [back, front] }, 16), visible)
  const revealed = valleyReference({ ...data, removed: front }, 16)
  assert.ok(visible.owner.every((id) => id === front))
  assert.ok(revealed.owner.every((id) => id === back))
  assert.ok(visible.depth.every((z, i) => z < revealed.depth[i]))
  const clear = valleyReference({ ...data, removed: front, ids: [front] })
  assert.ok(clear.owner.every((id) => id === -1))
  assert.deepEqual(clear.pixels[0], { id: null, depth: null, coverage: 0, owners: [] })
})
test('coverage uses the actual native sample lattice and reports non-convergence at the last permitted grid', () => {
  const input = witness()
  const solid = convergeReference({ ...input, ids: [front] })
  assert.equal(solid.converged, true)
  assert.equal(solid.result.samples, 256)
  const z = 2 - (0.91 * a.radius) / 2
  // Project the right edge of the front wall to 0.21 pixels inside this window.
  const position: Vec3 = [a.x + 0.61 * a.radius - (0.21 * z) / 540, a.y + 0.35, a.z + 2]
  const edge = {
    ...input,
    ids: [front],
    camera: { ...input.camera, position },
    window: { x: 960, y: 540, width: 1, height: 1 },
  }
  assert.equal(valleyReference(edge).pixels[0].coverage, 2 / 8)
  assert.equal(valleyReference(edge, 16).pixels[0].coverage, 3 / 16)
  const uncertain = convergeReference(edge)
  assert.equal(uncertain.converged, false)
  assert.equal(uncertain.result.samples, 1024)
  assert.equal(uncertain.result.pixels[0].coverage, 7 / 32)
  assert.deepEqual(
    uncertain.comparisons.map((c) => c.maxCoverageDelta),
    [1 / 16, 1 / 32],
  )
  const native = valleyReference(
    { ...edge, size: valleyPolicy.sizes[1], window: { x: 1920, y: 1080, width: 1, height: 1 } },
    16,
  )
  assert.equal(native.pixels[0].coverage, 7 / 16)
})
test('near clipping keeps a rear surface and rejects an invalid window', () => {
  const input = witness()
  const rear = valleyReference({ ...input, ids: [front], camera: { ...input.camera, near: 1 } })
  assert.ok(rear.depth.every((z) => Math.abs(z - (2 + (0.91 * a.radius) / 2)) < 1e-6))
  assert.throws(() => valleyReference({ ...input, window: { x: 1919, y: 1079, width: 2, height: 2 } }))
})
test('the actual C edit cuts out exactly the original tree in an independent full-population window', () => {
  const id = routeAt('C', 120).removed!
  const tree = placement(id)
  assert.equal(tree.species, 'pine')
  const target: Vec3 = [tree.x, tree.y + 0.55 * tree.radius, tree.z]
  const position: Vec3 = [tree.x, target[1] + 1, tree.z + 3]
  const data = {
    ...witness(),
    camera: { position, rotation: lookAt(position, target), fov: Math.PI / 3, near: 0.1 },
  }
  const before = valleyReference(data)
  assert.ok(before.owner.every((k) => k === id))
  const after = valleyReference({ ...data, removed: id })
  assert.ok(after.owner.every((k) => k !== id))
  assert.ok(before.depth.every((z, k) => z < after.depth[k]))
  assert.deepEqual(valleyReference({ ...data, removed: routeAt('C', 480).removed }), before)
})
