import type * as T from 'three/webgpu'
import { dFdx, dFdy, dot, float, mix, pow, vec3 } from 'three/tsl'

type Scalar = T.Node<'float'>
type Vector = T.Node<'vec3'>

// Linear reflectance, perceptual roughness, unit vectors pointing out of
// the surface. alpha = roughness², and the GGX distribution uses alpha².
export interface PhysicalSurface {
  baseColor: Vector
  metallic: Scalar
  roughness: Scalar
  dielectricF0: Scalar
  normal: Vector
}

export function filteredAlpha2(normal: Vector, roughness: Scalar, filter = true) {
  const alpha2 = roughness.clamp(0.09, 1).pow2().pow2()
  if (!filter) return alpha2
  // Tokuyoshi and Kaplanyan 2021, isotropic normal-space footprint.
  // Limit the kernel so an unrelated triangle cannot blur the whole lobe.
  const dx = dFdx(normal),
    dy = dFdy(normal)
  const variance = dot(dx, dx)
    .add(dot(dy, dy))
    .mul(1 / Math.PI)
  return alpha2.add(variance.min(0.18)).min(1)
}

export function physicalSurface(input: PhysicalSurface, filter = true) {
  const { normal } = input
  const albedo = input.baseColor.saturate()
  const metal = input.metallic.saturate()
  const f0 = mix(vec3(input.dielectricF0.saturate()), albedo, metal)
  const diffuse = albedo.mul(metal.oneMinus())
  const alpha2 = filteredAlpha2(normal, input.roughness, filter)

  function direct(view: Vector, light: Vector) {
    const halfway = view.add(light)
    const h = halfway.mul(dot(halfway, halfway).max(1e-12).inverseSqrt())
    const nl = dot(normal, light).saturate()
    const nv = dot(normal, view).saturate()
    const nh2 = dot(normal, h).saturate().pow2()
    const vh = dot(view, h).saturate()
    const fresnel = mix(f0, vec3(1), pow(vh.oneMinus(), 5))
    const distribution = alpha2.div(nh2.oneMinus().add(nh2.mul(alpha2)).pow2().mul(Math.PI))
    // Height-correlated Smith G2 divided by 4 (n·l) (n·v), in a form
    // that is finite for parallel, grazing and back-facing directions.
    const lambda = (cos: Scalar) => alpha2.add(alpha2.oneMinus().mul(cos.pow2())).sqrt()
    const visibility = float(0.5).div(
      nl
        .mul(lambda(nv))
        .add(nv.mul(lambda(nl)))
        .max(1e-7),
    )
    const specular = fresnel.mul(distribution.mul(visibility))
    const lambert = diffuse.mul(fresnel.oneMinus()).mul(1 / Math.PI)
    return lambert.add(specular).mul(nl).mul(nv.greaterThan(0).toFloat())
  }
  return { direct, diffuse, f0, alpha2 }
}
