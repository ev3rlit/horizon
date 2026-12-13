import * as T from 'three/webgpu'
import { coverRange, coverStride, groundCover } from '../engine/cover'
import type { World } from '../engine/world'
import type { Ground } from '../engine/adaptive'
import { stems } from './foliage'

// The absolute root, height, orientation, site and tint fit in two
// instanced vec4s. One draw and one bounded upload per changed window.
export function grassWindow(world: World, surface: Ground, material: T.Material) {
  const field = groundCover(world, surface)!
  const shape = stems('fescue')
  const patch = new T.InstancedBufferGeometry()
  patch.index = shape.index
  for (const [key, attribute] of Object.entries(shape.attributes)) patch.setAttribute(key, attribute)
  const rows = new T.InstancedInterleavedBuffer(field.values, coverStride)
  patch.setAttribute('plantRoot', new T.InterleavedBufferAttribute(rows, 4, 0))
  patch.setAttribute('plantShape', new T.InterleavedBufferAttribute(rows, 4, 4))
  patch.instanceCount = 0
  const mesh = new T.Mesh(patch, material)
  // The buffer contains a camera-centred neighbourhood. Frustum culling
  // and picking the tiny source mesh at the world origin are incorrect.
  mesh.frustumCulled = false
  mesh.receiveShadow = true
  mesh.raycast = () => {}
  let low = Infinity,
    high = -Infinity
  return {
    mesh,
    settings: JSON.stringify(world.groundCover),
    update(eye: T.Vector3, origin: T.Vector3) {
      if (field.update(eye.x + origin.x, eye.z + origin.z)) {
        patch.instanceCount = field.count
        rows.needsUpdate = true
        low = Infinity
        high = -Infinity
        const end = field.count * coverStride
        for (let k = 1; k < end; k += coverStride) {
          const height = field.values[k]
          low = Math.min(low, height)
          high = Math.max(high, height)
        }
      }
      const y = eye.y + origin.y
      mesh.visible = y >= low - coverRange && y <= high + coverRange
    },
    dispose() {
      patch.dispose()
      shape.dispose()
    },
  }
}
