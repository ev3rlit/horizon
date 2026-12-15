import assert from 'node:assert/strict'
import { PerspectiveCamera, Vector3 } from 'three'
import { cameraNear, clipping } from '../../dist/core/policy.js'

// A clear eye point does not guarantee that the bottom of a wide frame
// clears an uphill bank. Check the near plane at the actual 2.4:1 gate,
// including the less forgiving frustum on a machine without the packs.
export function gateClearance(world, views, bed) {
  const ground = (x, z) => Math.max(world.water?.level ?? -Infinity, bed(x, z))
  const camera = new PerspectiveCamera(50, 2.4, clipping.near, clipping.far)
  const point = new Vector3()
  const planes = new Set([
    cameraNear(world, true, false),
    cameraNear(world, true, true),
    cameraNear(world, false, true),
  ])
  let floor = Infinity
  for (const view of views) {
    camera.position.set(...view.eye)
    camera.lookAt(...view.target)
    camera.updateMatrixWorld()
    camera.fov = view.fov
    for (const near of planes) {
      camera.near = near
      camera.updateProjectionMatrix()
      for (const row of [-1, 0, 1])
        for (let i = -6; i <= 6; i++) {
          point.set(i / 6, row, -1).unproject(camera)
          floor = Math.min(floor, point.y - ground(point.x, point.z))
        }
      assert.ok(floor > 0, [world.name, view.id, '근평면', near, floor].join(' · '))
    }
  }
  return floor
}
