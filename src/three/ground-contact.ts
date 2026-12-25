import * as T from 'three/webgpu'
import { smoothstep, texture, uniform, vec2 } from 'three/tsl'
import type { Ground } from '../../packages/engine/src/adaptive'
import { surfaceAt } from '../../packages/engine/src/rocks'

// Height relative to the central triangle keeps centimetre resolution even
// at a high elevation. The field covers the local alluvial terrace only.
export function groundContact(focus: [number, number], size = 512, span = 96) {
  const data = new Uint16Array(size * size)
  const map = new T.DataTexture(data, size, size, T.RedFormat, T.HalfFloatType)
  map.magFilter = map.minFilter = T.LinearFilter
  const datum = uniform(0)
  let mesh: Ground | undefined
  return {
    map,
    datum,
    set(ground: Ground) {
      if (mesh === ground) return
      const [cx, cz] = focus
      datum.value = surfaceAt(ground, cx, cz)
      for (let row = 0; row < size; row++) {
        const z = cz + ((row + 0.5) / size - 0.5) * span
        for (let col = 0; col < size; col++) {
          const x = cx + ((col + 0.5) / size - 0.5) * span
          data[row * size + col] = T.DataUtils.toHalfFloat(surfaceAt(ground, x, z) - datum.value)
        }
      }
      map.needsUpdate = true
      mesh = ground
    },
    mask(p: T.Node<'vec3'>, grain: T.Node<'float'>) {
      const q = p.xz.sub(vec2(...focus)).div(span)
      const inside = smoothstep(0.38, 0.49, q.x.abs().max(q.y.abs())).oneMinus()
      const clearance = p.y.sub(datum).sub(texture(map, q.add(0.5)).r)
      return smoothstep(0.002, 0.135, clearance.add(grain.sub(0.5).mul(0.112)))
        .oneMinus()
        .mul(inside)
    },
    dispose() {
      map.dispose()
      mesh = undefined
    },
  }
}
