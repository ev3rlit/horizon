import * as T from 'three/webgpu'
import { coverRange, coverStride, groundCover } from '../engine/cover'
import type { World } from '../engine/world'
import type { Ground } from '../engine/adaptive'
import { sward } from './sward'

// The absolute root, height, orientation, site and tint fit in two
// instanced vec4s. Keep a fixed-capacity GPU allocation. Compact the
// visible prefix separately from the deterministic, tile-bound CPU cache.
export function grassWindow(world: World, surface: Ground, material: T.Material) {
  const field = groundCover(world, surface, true)!
  const shape = sward(world.terrain.elevation?.biome === 'sandstone')
  const patch = new T.InstancedBufferGeometry()
  patch.index = shape.index
  for (const [key, attribute] of Object.entries(shape.attributes)) patch.setAttribute(key, attribute)
  const stream = new Float32Array(field.values.length)
  const rows = new T.InstancedInterleavedBuffer(stream, coverStride)
  patch.setAttribute('plantRoot', new T.InterleavedBufferAttribute(rows, 4, 0))
  patch.setAttribute('plantShape', new T.InterleavedBufferAttribute(rows, 4, 4))
  patch.instanceCount = 0
  const mesh = new T.Mesh(patch, material)
  // The buffer contains a camera-centred neighbourhood. Frustum culling
  // and picking the tiny source mesh at the world origin are incorrect.
  mesh.frustumCulled = false
  mesh.receiveShadow = true
  mesh.raycast = () => {}
  const mirror = !!world.water && world.render.passes?.reflections !== false
  const clip = new T.Matrix4(),
    frustum = new T.Frustum(),
    ball = new T.Sphere()
  // A stem's width is <= 1.93 times its height. The shader adds
  // <= ((.45 + .16 + .25) * .65 + .08) * hypot(1, .36) times its height.
  // Compute a conservative spherical envelope once for this base mesh.
  const base = shape.getAttribute('position')
  let extent = 0
  for (let j = 0; j < base.count; j++)
    extent = Math.max(extent, Math.hypot(1.93 * base.getX(j), base.getY(j), 1.93 * base.getZ(j)))
  extent += 0.77
  // 1 cm covers rounding after the float32 translation to the local eye.
  const limit = (coverRange + 0.01) ** 2
  const indices = new Int32Array(stream.length / coverStride)
  return {
    mesh,
    settings: JSON.stringify(world.groundCover),
    update(camera: T.PerspectiveCamera, origin: T.Vector3) {
      const eye = camera.position
      let changed = field.update(eye.x + origin.x, eye.z + origin.z)
      // A reflected camera can see roots outside the eye frustum at a
      // different elevation. Keep the entire horizontal disc in that case.
      if (!mirror) {
        camera.updateMatrixWorld()
        clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        frustum.setFromProjectionMatrix(clip, camera.coordinateSystem, camera.reversedDepth)
      }
      const src = field.values,
        end = field.count * coverStride
      let count = 0
      for (let k = 0; k < end; k += coverStride) {
        const x = src[k] - origin.x,
          y = src[k + 1] - origin.y,
          z = src[k + 2] - origin.z
        const dx = x - eye.x,
          dy = mirror ? 0 : y - eye.y,
          dz = z - eye.z
        if (dx * dx + dy * dy + dz * dz > limit) continue
        if (!mirror) {
          ball.center.set(x, y, z)
          ball.radius = extent * src[k + 3] + 0.01
          if (!frustum.intersectsSphere(ball)) continue
        }
        if (indices[count] !== k) changed = true
        indices[count++] = k
      }
      if (count && (changed || patch.instanceCount < count)) {
        let dst = 0
        for (let i = 0; i < count; i++) {
          const k = indices[i]
          for (let n = 0; n < coverStride; n++) stream[dst++] = src[k + n]
        }
        rows.clearUpdateRanges()
        rows.addUpdateRange(0, dst)
        rows.needsUpdate = true
      }
      patch.instanceCount = count
      mesh.visible = count > 0
    },
    dispose() {
      patch.dispose()
      shape.dispose()
    },
  }
}
