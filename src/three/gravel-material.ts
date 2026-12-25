import * as T from 'three/webgpu'
import {
  attribute,
  dot,
  float,
  mix,
  normalize,
  normalWorld,
  positionLocal,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
} from 'three/tsl'
import { physicalSurface } from './brdf'
import { surfaceMaps } from './surface-maps'
import { compact } from './compact-alpine'
import type { Frame } from '../../packages/engine/src/time'
import colorMap from '../../examples/studio/assets/alpine/gravel/diff.jpg?url'
import normalMap from '../../examples/studio/assets/alpine/gravel/nor_gl.jpg?url'
import surfaceMap from '../../examples/studio/assets/alpine/gravel/surface.png?url'

type V3 = T.Node<'vec3'>
type Scalar = T.Node<'float'>

// Shortest-arc reorientation in a right handed (east, north, up) frame.
// The reference normal points into the upper hemisphere on river terraces.
export function reorient(base: V3, detail: V3) {
  const t = base.add(vec3(0, 0, 1))
  const u = detail.mul(vec3(-1, -1, 1))
  return normalize(t.mul(dot(t, u).div(t.z.max(1e-5))).sub(u))
}

export function gravelMaterial(
  level: number,
  p: V3,
  ray: V3,
  sun: V3,
  light: Scalar,
  solar: V3,
  sky: V3,
  horizon: V3,
  small = false,
) {
  const photos = surfaceMaps(
    small ? compact.gravel : { albedo: colorMap, normal: normalMap, surface: surfaceMap },
  )
  const { albedo, normal, surface } = photos.maps
  albedo.colorSpace = T.SRGBColorSpace
  const side = small ? 512 : 1024
  const heights = new Uint8Array(side * side)
  const ready = photos.ready.then(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = side
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(surface.image as HTMLImageElement, 0, 0)
    const pixels = ctx.getImageData(0, 0, side, side).data
    for (let i = 0; i < heights.length; i++) heights[i] = pixels[4 * i + 2]
  })
  const offset = uniform(new T.Vector2()),
    wet = uniform(0),
    range = uniform(0),
    amount = uniform(1),
    strength = uniform(1),
    sand = uniform(1)
  const deposit = attribute('deposit', 'vec2')
  const radius = positionLocal.xz.sub(offset).length()
  const fade = smoothstep(0.44, 1.1, radius).oneMinus()
  // Keep the underlying mesh in the valleys. High grains appear first
  // in thin deposits. Fade through the actual bed, with no transparent skirt.
  const coverage = deposit.y.mul(amount).mul(fade).saturate()
  const lift = deposit.x
    .sub(0.29)
    .max(0.024)
    .mul(coverage)
    .sub(smoothstep(0.0, 0.28, coverage).oneMinus().mul(0.3))
    .mul(range)
    .sub(0.00055)
  const position = positionLocal.add(vec3(0, lift, 0))
  const uv = vec2(p.x, p.z.negate()).mul(0.5)
  const scan = texture(normal, uv).rgb.mul(2).sub(1)
  const fine = texture(normal, uv.mul(8.37).add(0.357)).rgb.mul(2).sub(1)
  const micro = normalize(vec3(fine.xy.mul(strength.mul(0.126)), fine.z.max(0.45)))
  const relief = reorient(normalize(vec3(scan.xy.mul(0.7), scan.z.max(0.24))), micro)
  const tangent = reorient(vec3(normalWorld.x, normalWorld.z.negate(), normalWorld.y), relief)
  const n = vec3(tangent.x, tangent.z, tangent.y.negate())
  const properties = texture(surface, uv)
  const ao = properties.r
  const toe = smoothstep(0.0, 0.29, p.y.sub(level)).oneMinus()
  const film = toe.mul(0.71).add(wet.mul(0.38)).saturate()
  const sediment = smoothstep(0.37, 0.63, properties.b).oneMinus().mul(sand).saturate()
  const tint = mix(vec3(1.03, 0.98, 0.93), vec3(1.46, 1.17, 0.92), sediment)
  const baseColor = texture(albedo, uv).rgb.mul(tint).mul(film.mul(-0.46).add(1))
  const brdf = physicalSurface({
    baseColor,
    normal: n,
    metallic: float(0),
    roughness: properties.g.mul(film.mul(-0.46).add(1)).clamp(0.31, 0.97),
    dielectricF0: mix(float(0.04), float(0.021), film),
  })
  const view = ray.negate()
  const facing = smoothstep(0, 0.32, dot(view, n))
  const lambert = brdf.diffuse.mul(dot(n, sun).saturate())
  const direct = mix(lambert, brdf.direct(view, sun).mul(Math.PI), facing.mul(0.53))
    .mul(2.25)
    .mul(solar)
    .mul(light)
    .mul(ao.mul(0.64).add(0.36))
  const ambient = sky.mul(0.61).add(horizon.mul(n.y.mul(0.28).add(0.32)))
  const radiance = direct.add(brdf.diffuse.mul(ambient).mul(ao.mul(0.69).add(0.31)))
  return {
    ready,
    heights,
    position,
    radiance,
    dispose: photos.dispose,
    update(frame: Frame) {
      const [x, y, z] = frame.pose.eye
      offset.value.set(x - Math.round(x * 4) * 0.25, z - Math.round(z * 4) * 0.25)
      wet.value = frame.wetness
      strength.value = frame.materialLayers.detail
      amount.value = frame.materialLayers.gravel
      sand.value = frame.materialLayers.sand
      range.value = frame.materialLayers.height * 0.001 * (1 - smoothRise(y - level))
    },
  }
}
function smoothRise(h: number) {
  const t = Math.max(0, Math.min(1, (h - 2.35) / 2.35))
  return t * t * (3 - 2 * t)
}
