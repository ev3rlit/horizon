import * as T from 'three/webgpu'
import { bedSampler } from '../../packages/engine/src/turf'
import { surfaceAt } from '../../packages/engine/src/rocks'
import { clamp, smooth } from '../../packages/engine/src/time'
import type { Frame } from '../../packages/engine/src/time'
import { noise } from '../../packages/engine/src/terrain'
import type { GrassSite } from '../../packages/engine/src/sward'
import { turfShadowLayer } from './contact'

// A fixed 3.90625 mm lattice. Snap the *window*, never the surface.
// The outer 12.5 cm are buried even at the most distant snap point.
const steps = 640,
  pitch = 1 / 256,
  row = steps + 1
export const gravelSpan = steps * pitch
export function gravelHeight(pixels: Uint8Array, x: number, z: number) {
  // One vertex every one (compact) or two (full) texels. Bilinear at the
  // texel corner, including negative coordinates and the 2 m repeat.
  const side = pixels.length === 512 * 512 ? 512 : 1024
  const mask = side - 1
  const u = (x * (side / 2)) & mask,
    v = (z * (side / 2)) & mask
  const left = (u + mask) & mask,
    above = ((v + mask) & mask) * side
  return (
    (pixels[above + left] + pixels[above + u] + pixels[side * v + left] + pixels[side * v + u]) /
    (4 * 255)
  )
}

export function gravelDeposit(
  grade: number,
  curvature: number,
  runoff: number,
  height: number,
  variation: number,
  weathering: number,
) {
  const bank = 1 - smooth(0.85, 2.4, height)
  const erosion = weathering * runoff * smooth(0.08, 0.55, grade)
  const fill = clamp(curvature * 7 + runoff * weathering * 0.41, -0.4, 0.4)
  return (1 - smooth(0.33, 0.71, grade)) * bank * clamp(0.79 + fill - erosion + (variation - 0.5) * 0.56)
}

export function gravelPatch(site: GrassSite, relief: Uint8Array, material: T.Material) {
  const geo = new T.BufferGeometry()
  const positions = new T.BufferAttribute(new Float32Array(row * row * 3), 3)
  const deposits = new T.BufferAttribute(new Float32Array(row * row * 2), 2)
  const indices = new Uint32Array(steps * steps * 6)
  for (let z = 0, k = 0; z < steps; z++)
    for (let x = 0; x < steps; x++) {
      const a = z * row + x,
        b = a + row
      indices[k++] = a
      indices[k++] = b
      indices[k++] = a + 1
      indices[k++] = a + 1
      indices[k++] = b
      indices[k++] = b + 1
    }
  geo.setIndex(new T.BufferAttribute(indices, 1))
  geo.setAttribute('position', positions)
  geo.setAttribute('deposit', deposits)
  const mesh = new T.Mesh(geo, material)
  mesh.name = 'Alluvial gravel'
  mesh.castShadow = mesh.receiveShadow = true
  mesh.layers.enable(turfShadowLayer)
  mesh.frustumCulled = false
  const sample = bedSampler({ ...site, potential: site.terrain.runoff ?? site.potential })
  const stride = 16,
    side = steps / stride + 1,
    field = new Float32Array(side * side)
  let cx = NaN,
    cz = NaN,
    weather = NaN
  function rebuild() {
    const x0 = cx - gravelSpan / 2,
      z0 = cz - gravelSpan / 2
    const floor = (x: number, z: number) => surfaceAt(site.terrain, x, z)
    // Signed residual below the local 64 cm chord is positive in a hollow.
    for (let j = 0; j < side; j++)
      for (let i = 0; i < side; i++) {
        const x = x0 + i * stride * pitch,
          z = z0 + j * stride * pitch
        const { height, dx, dz, habitat } = sample(x, z)
        const curvature =
          (floor(x - 0.32, z) + floor(x + 0.32, z) + floor(x, z - 0.32) + floor(x, z + 0.32)) * 0.25 -
          height
        field[j * side + i] = gravelDeposit(
          Math.hypot(dx, dz),
          curvature,
          site.terrain.runoff ? habitat : 0,
          height - site.level,
          noise(x * 3.4, z * 3.4, site.seed + 812),
          weather,
        )
      }
    for (let j = 0, k = 0; j <= steps; j++)
      for (let i = 0; i <= steps; i++, k++) {
        const x = x0 + i * pitch,
          z = z0 + j * pitch
        const a = Math.min(i >> 4, side - 2),
          b = Math.min(j >> 4, side - 2),
          q = b * side + a
        const u = i / stride - a,
          v = j / stride - b
        const fill =
          (field[q] * (1 - u) + field[q + 1] * u) * (1 - v) +
          (field[q + side] * (1 - u) + field[q + side + 1] * u) * v
        const h = gravelHeight(relief, x, z)
        positions.setXYZ(k, x - cx, sample(x, z).height, z - cz)
        deposits.setXY(k, h, fill)
      }
    positions.needsUpdate = deposits.needsUpdate = true
    geo.computeVertexNormals()
  }
  return {
    mesh,
    update(frame: Frame, origin: T.Vector3) {
      const [x, y, z] = frame.pose.eye
      const level = site.level
      mesh.visible =
        Math.max(Math.abs(x), Math.abs(z)) < 15998 &&
        y - level < 4.8 &&
        y > level - 0.6 &&
        frame.materialLayers.height > 0 &&
        frame.materialLayers.gravel > 0 &&
        y - surfaceAt(site.terrain, x, z) < 2.5
      if (!mesh.visible) return
      const sx = Math.round(x * 4) * 0.25,
        sz = Math.round(z * 4) * 0.25
      if (sx !== cx || sz !== cz || weather !== frame.weathering) {
        cx = sx
        cz = sz
        weather = frame.weathering
        rebuild()
      }
      mesh.position.set(cx - origin.x, -origin.y, cz - origin.z)
    },
    dispose() {
      geo.dispose()
    },
  }
}
