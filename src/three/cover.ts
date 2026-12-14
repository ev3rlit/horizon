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
  const shape = sward(world.terrain.elevation?.biome !== 'grassland')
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
  // The packed stream is spatially coherent within a 4 m tile. Quickly
  // reject whole runs before testing individual roots. A run may cross
  // cells, so bound its actual positions including their vertical span.
  const block = 96 * coverStride
  const bounds = new Float64Array(Math.ceil(stream.length / block) * 5)
  const src = field.values
  const enclose = (start: number, last: number, j: number) => {
    let x0 = Infinity,
      y0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity,
      z1 = -Infinity,
      height = 0
    for (let k = start; k < last; k += coverStride) {
      x0 = Math.min(x0, src[k])
      y0 = Math.min(y0, src[k + 1])
      z0 = Math.min(z0, src[k + 2])
      x1 = Math.max(x1, src[k])
      y1 = Math.max(y1, src[k + 1])
      z1 = Math.max(z1, src[k + 2])
      height = Math.max(height, src[k + 3])
    }
    bounds[j] = (x0 + x1) * 0.5
    bounds[j + 1] = (y0 + y1) * 0.5
    bounds[j + 2] = (z0 + z1) * 0.5
    // The half-diagonal covers all roots and an extra millimetre
    // keeps both coarse tests outside their per-plant counterparts.
    const r = 0.5 * Math.hypot(x1 - x0, y1 - y0, z1 - z0) + 0.011
    bounds[j + 3] = (r + coverRange) ** 2
    bounds[j + 4] = r + height * extent
  }
  return {
    mesh,
    settings: JSON.stringify(world.groundCover),
    update(camera: T.PerspectiveCamera, origin: T.Vector3) {
      const eye = camera.position
      const shifted = field.update(eye.x + origin.x, eye.z + origin.z)
      let changed = shifted
      // A reflected camera can see roots outside the eye frustum at a
      // different elevation. Keep the entire horizontal disc in that case.
      if (!mirror) {
        camera.updateMatrixWorld()
        clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        frustum.setFromProjectionMatrix(clip, camera.coordinateSystem, camera.reversedDepth)
      }
      const end = field.count * coverStride
      let count = 0
      for (let start = 0, j = 0; start < end; start += block, j += 5) {
        const last = Math.min(start + block, end)
        if (end >= block * 2) {
          if (shifted) enclose(start, last, j)
          ball.center.set(bounds[j] - origin.x, bounds[j + 1] - origin.y, bounds[j + 2] - origin.z)
          const a = ball.center.x - eye.x,
            b = mirror ? 0 : ball.center.y - eye.y,
            c = ball.center.z - eye.z
          if (a * a + b * b + c * c > bounds[j + 3]) continue
          ball.radius = bounds[j + 4]
          if (!mirror && !frustum.intersectsSphere(ball)) continue
        }
        for (let k = start; k < last; k += coverStride) {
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
