import type { Node } from 'three/webgpu'
import { float, mix, smoothstep } from 'three/tsl'

type Scalar = Node<'float'>

// Density max(1-|x|,0). Heights are in half-widths from the layer
// centre. Integrate the vertical envelope exactly before sampling its
// horizontal variation. C is twice the centred CDF and spans [-1,1].
export function mistPath(a: Scalar, b: Scalar) {
  function cdf(x: Scalar) {
    const h = x.clamp(-1, 1)
    return h.mul(float(2).sub(h.abs()))
  }
  const u = cdf(a),
    v = cdf(b)
  const dy = b.sub(a)
  const inv = dy.sign().div(dy.abs().max(0.00001))
  // The divided difference loses bits near the horizontal. Blend through
  // its analytic limit, including the case where both endpoints coincide.
  const tilt = smoothstep(0.0005, 0.005, dy.abs())
  const flat = float(1).sub(a.add(b).mul(0.5).abs()).max(0)
  const weight = mix(flat, v.sub(u).mul(0.5).mul(inv), tilt).saturate()
  return {
    weight,
    sample(t: number) {
      const p = mix(u, v, t)
      const height = p.div(float(1).sub(p.abs()).max(0).sqrt().add(1))
      return mix(float(t), height.sub(a).mul(inv).saturate(), tilt)
    },
  }
}
