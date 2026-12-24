import {
  Fn,
  float,
  ivec2,
  mix,
  screenCoordinate,
  screenSize,
  smoothstep,
  textureLoad,
  uniform,
  vec2,
} from 'three/tsl'
import type { RiverSource } from '../river-optics'
import type { Scalar, V2 } from './light'

// Short-range screen-space obscurance over the opaque HDR source. For a
// plane, inverse view depth is affine and opposing horizon slopes cancel.
// Only positive concavity survives. Reject disjoint silhouettes rather
// than drawing a dark contour around sea stacks and the water surface.
export function beachOcclusion(source: RiverSource, orthographic = false) {
  const lens = uniform(1)
  const correction = uniform(0)
  const zNear = uniform(1)
  const depth = (q: V2) => {
    const d = textureLoad(source.depth, ivec2(q.clamp(vec2(0), screenSize.sub(1))), 0).r
    const z = source.reversed ? d : d.oneMinus()
    return orthographic ? z : z.add(correction).max(1e-9)
  }
  const visibility = Fn(() => {
    const center = depth(screenCoordinate)
    const metres = orthographic ? lens.mul(screenSize.y) : lens.mul(screenSize.y).div(center)
    let sum: Scalar = float(0)
    for (const [length, angle, weight] of [
      [2.4, 0, 0.47],
      [6.4, 0.47, 0.33],
      [16, 0.21, 0.2],
    ]) {
      for (let j = 0; j < 3; j++) {
        const a = angle + (j * Math.PI) / 3
        const offset = vec2(Math.cos(a), Math.sin(a))
          .mul(screenSize.y.mul(length / 820).max(1.5))
          .round()
        const step = metres.div(offset.length())
        const slope = (sign: number) =>
          depth(screenCoordinate.add(offset.mul(sign)))
            .sub(center)
            .mul(step)
        const a0 = slope(1),
          b0 = slope(-1)
        const sine = (t: Scalar) => t.mul(t.pow2().add(1).inverseSqrt())
        const visible = smoothstep(3.2, 11, a0.abs().max(b0.abs())).oneMinus()
        const bend = sine(a0).add(sine(b0)).sub(0.074).saturate().mul(visible)
        sum = sum.add(bend.mul(weight / 3))
      }
    }
    return mix(float(1), sum.mul(-1.07).exp(), smoothstep(8, 57, orthographic ? zNear.sub(center.mul(correction)) : zNear.div(center)).oneMinus())
  })()
  return {
    visibility,
    update(near: number, far: number, scale: number) {
      zNear.value = orthographic ? far : near
      correction.value = orthographic ? far - near : near / (far - near)
      lens.value = orthographic ? scale * (far - near) : scale
    },
  }
}
