import { Color } from 'three/webgpu'
import { uniform } from 'three/tsl'
import type { Pigments } from '../engine/pigments'

// Only nodes referenced by the selected material graph reach the GPU.
// Share each uniform between the ground and boulders and parse a hex
// string only when it actually changes. Color.setStyle decodes sRGB.
export function pigmentNodes() {
  const input = () => uniform(new Color())
  const rock = input(),
    high = input(),
    sand = input(),
    earth = input(),
    oxide = input(),
    tuff = input(),
    water = input(),
    sediment = input(),
    ash = input()
  const ashGain = new Color(3.55, 4.64, 4.58)
  let old: Pigments | undefined
  return {
    rock,
    high,
    sand,
    earth,
    oxide,
    tuff,
    water,
    sediment,
    ash,
    update(next: Pigments) {
      if (next.rock !== old?.rock) {
        rock.value.setStyle(next.rock)
        ash.value.copy(rock.value).multiply(ashGain)
      }
      if (next.high !== old?.high) high.value.setStyle(next.high)
      if (next.sand && next.sand !== old?.sand) sand.value.setStyle(next.sand)
      if (next.earth && next.earth !== old?.earth) earth.value.setStyle(next.earth)
      if (next.oxide && next.oxide !== old?.oxide) oxide.value.setStyle(next.oxide)
      if (next.tuff && next.tuff !== old?.tuff) tuff.value.setStyle(next.tuff)
      if (next.water && next.water !== old?.water) water.value.setStyle(next.water)
      if (next.sediment && next.sediment !== old?.sediment) sediment.value.setStyle(next.sediment)
      old = next
    },
  }
}
export type PigmentNodes = ReturnType<typeof pigmentNodes>
