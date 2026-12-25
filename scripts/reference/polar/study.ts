import { PNG } from 'pngjs'
import { pinhole } from '../../../src/reference/camera'
import { add, at, scale } from '../../../src/reference/math'
import { materials, type Station } from '../../../examples/studio/polar-relay/reference/instances'
import type { Primary } from '../../../examples/studio/polar-relay/reference/primary'
import { flurries } from './flurries'
import { clamp, noise, sky, surface } from './surfaces'

// The display study is separate from render.ts. It reuses the first hit
// at each camera sample; no reference pixels or target landmarks are inputs.
function positions(p: Primary, station: Station) {
  const camera = pinhole(station.scene.data.camera, p.width, p.height)
  const out = new Float32Array(p.width * p.height * 3)
  for (let y = 0, i = 0; y < p.height; y++)
    for (let x = 0; x < p.width; x++, i++) {
      if (p.depth[i]) out.set(at(camera(x, y, p.u, p.v), p.depth[i]), 3 * i)
    }
  return out
}

const offsets = Array.from({ length: 24 }, (_, j) => {
  const r = 1.5 + 31 * (j / 24) ** 2
  return [Math.round(r * Math.cos(j * 2.4)), Math.round(r * Math.sin(j * 2.4))]
})

function occlusion(p: Primary, xyz: Float32Array, i: number, x: number, y: number) {
  const k = i * 3
  let sum = 0
  for (const [a, b] of offsets) {
    if (x + a < 0 || x + a >= p.width || y + b < 0 || y + b >= p.height) continue
    const j = i + a + b * p.width
    if (!p.depth[j]) continue
    const dx = xyz[3 * j] - xyz[k],
      dy = xyz[3 * j + 1] - xyz[k + 1],
      dz = xyz[3 * j + 2] - xyz[k + 2]
    const r2 = dx * dx + dy * dy + dz * dz
    if (r2 > 1.44 || r2 <= 0.000002) continue
    const h = dx * p.normal[k] + dy * p.normal[k + 1] + dz * p.normal[k + 2]
    if (h > 0) sum += Math.max(0, h / Math.sqrt(r2) - 0.06) / (1 + r2 * 6)
  }
  return Math.max(0.38, 1 - (1.96 * sum) / offsets.length)
}

// A broken cap of frost on the near side of an exposed metal lip.
// The band is at most a pixel wide. Its coverage varies in world space.
export function rim(
  { depth, width }: Pick<Primary, 'depth' | 'width'>,
  i: number,
  id: number,
  wx: number,
  wy: number,
  wz: number,
) {
  const d = depth[i]
  const x = i % width
  if (d < 67 && x > 0 && i >= width && x + 1 < width && i + width < depth.length && id > 0) {
    const gap = d * 0.009
    const open = (j: number) => !depth[j] || depth[j] > d + gap
    const edge = (open(i - width) ? 0.78 : 0) + (open(i + 1) ? 0.3 : 0) + (open(i - 1) ? 0.14 : 0)
    if (edge > 0) {
      const ice = clamp(
        (noise(wx * 21 + wz * 13, wy * 21 + wz * 3) + 0.3 * noise(wx * 83, wy * 91 + wz * 46) - 0.36) *
          2.2,
      )
      return edge * ice * (materials[id] === 'iron' ? 0.87 : 0.48)
    }
  }
  return 0
}

export function study(station: Station, p: Primary) {
  const { width, height, depth, material, normal } = p
  const xyz = positions(p, station)
  const rgb = new Float32Array(width * height * 3)
  const lights = station.scene.lights.map(({ corner, u, v, radiance, area, normal }) => ({
    centre: add(corner, scale(add(u, v), 0.5)),
    power: area * radiance[0],
    down: normal[1] < -0.98,
    red: radiance[1] / radiance[0] < 0.18,
    flux: radiance[0],
    sx: 0,
    sy: 0,
    n: 0,
  }))
  const ground = p.names.indexOf('snowfield')
  const local = lights.filter((l) => !l.red && l.power > 0.15 && l.centre[2] > -49)
  const camera = pinhole(station.scene.data.camera, width, height)
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i++) {
      const k = i * 3,
        d = depth[i]
      const ray = camera(x, y, p.u, p.v).direction
      const [airR, airG, airB] = sky(ray[0], ray[1])
      const id = material[i]
      let r = airR,
        g = airG,
        b = airB
      if (id >= materials.length) {
        const light = lights[id - materials.length]
        light.sx += x
        light.sy += y
        light.n++
        const window = 1 - clamp((light.flux - 4.8) / 25)
        r = 274 - window * 23
        g = light.red ? 155 : 231 - window * 32
        b = light.red ? 114 : 133 + clamp(light.flux / 24) * 85 - window * 33
      } else if (id >= 0) {
        const wx = xyz[k],
          wy = xyz[k + 1],
          wz = xyz[k + 2]
        const nx = normal[k],
          ny = normal[k + 1],
          nz = normal[k + 2]
        const base =
          p.groups[i] === ground ? [72, 149, 194] : surface(materials[id], wx, wy, -wz, nx, ny, nz, d)
        const coating = p.coatings.get(i)
        const ao = occlusion(p, xyz, i, x, y)
        const fog = noise(wx * 0.084 + wy * 0.039, wz * 0.045) * 0.17 - 0.085
        const axial = Math.sqrt(0.11 * d * d + 0.89 * wz * wz)
        const layer = noise(ray[0] * 13 + ray[1] * 9, ray[1] * 38 + 2) * 0.51 + 0.55
        const spindrift = Math.exp(-Math.abs(wy) * 0.5) * clamp((axial - 13) / 27)
        const density =
          (axial / 49.9) ** 2.29 * (1 + fog) + Math.max(0, -wy - 12) * 0.073 + layer * spindrift * 0.36
        const visibility = Math.exp(-density)
        r = mixAir(
          base[0] * (coating ? Math.sqrt(coating[0] / 0.45) : 1) * ao,
          airR + spindrift * 11,
          visibility,
        )
        g = mixAir(
          base[1] * (coating ? Math.sqrt(coating[1] / 0.45) : 1) * ao,
          airG + spindrift * 5,
          visibility,
        )
        b = mixAir(base[2] * (coating ? Math.sqrt(coating[2] / 0.45) : 1) * ao, airB, visibility)
        const cover = rim(p, i, id, wx, wy, wz) * visibility
        r += (103 - r) * cover
        g += (179 - g) * cover
        b += (222 - b) * cover
        if (wx < 1.6 && wy < 13.1) {
          let spill = 0
          for (const light of local) {
            const [lx, ly, lz] = light.centre
            const dx = lx - wx,
              dy = ly - wy,
              dz = lz - wz
            const dist = dx * dx + dy * dy + dz * dz
            if (dist > 61) continue
            const cosine = Math.max(0, dx * nx + dy * ny + dz * nz) / Math.sqrt(dist + 0.016)
            if (light.down) {
              if (dy <= 0) continue
              // The display study suggests a broad pool under the overhead
              // row, with a shallow tail along the polished snow. Both stay
              // in world space as the camera moves.
              const stripe = Math.exp(-0.57 * (dx + 0.21 * dy) ** 2)
              const pool = Math.exp(-0.106 * (dz + 0.94 * dy) ** 2)
              const edge = clamp((61 - dist) / 15)
              spill += light.power * stripe * pool * edge * (0.0012 + 0.083 * clamp(ny))
            } else {
              const falloff = light.flux >= 35 ? 0.69 : 0.41
              spill +=
                (light.power * (0.028 + falloff * cosine) * Math.exp(-dist * 0.26)) / (dist + 0.59)
            }
          }
          const energy = spill * Math.sqrt(visibility) * ao * (0.56 + 0.78 * noise(wx * 7, wz * 6))
          const intensity = 1 - Math.exp(-energy * 1.12)
          r += (274 - r) * intensity + energy * 20
          g += (206 - g) * intensity + energy * 10
          b += (151 - b) * intensity + energy * 14
        }
      }
      rgb[k] = r
      rgb[k + 1] = g
      rgb[k + 2] = b
    }
  return atmosphere(rgb, p, station, lights)
}

type LightSpot = { n: number; sx: number; sy: number; flux: number; red: boolean }
export function atmosphere(
  rgb: Float32Array,
  p: Pick<Primary, 'width' | 'height' | 'u' | 'v' | 'depth'>,
  station: Station,
  lights: LightSpot[],
  diffusion = 1,
) {
  const { width, height, depth } = p
  const camera = pinhole(station.scene.data.camera, width, height)
  // Soft halos from visible light samples only. A fully occluded emitter
  // contributes no halo. Width follows projected area and the film size.
  for (const l of lights) {
    if (!l.n) continue
    const cx = l.sx / l.n,
      cy = l.sy / l.n
    const radius =
      Math.sqrt(l.n) *
        (l.flux > 64 ? 0.86 : 0.72) *
        (l.red ? 1 : 1 + (diffusion - 1) * clamp((l.flux - 10) / 25)) +
      height / 580
    const span = radius * (l.red ? 5 : 9)
    const power = clamp(0.08 + l.flux * 0.019) * (l.red ? 0.63 : 1)
    for (let y = Math.max(0, Math.floor(cy - span)); y <= Math.min(height - 1, cy + span); y++) {
      for (let x = Math.max(0, Math.floor(cx - span)); x <= Math.min(width - 1, cx + span); x++) {
        const k = (y * width + x) * 3
        const r2 = ((x - cx) ** 2 + (y - cy) ** 2) / (radius * radius)
        const glow =
          power *
          (0.84 * Math.exp(-r2 * 1.93) + 0.42 * Math.exp(-r2 * 0.22) + 0.17 * Math.exp(-r2 * 0.044)) *
          clamp(2 - (2 * r2 * radius * radius) / (span * span))
        rgb[k] += glow * 189
        rgb[k + 1] += glow * (l.red ? 49 : 94)
        rgb[k + 2] += glow * (l.red ? 37 : 39)
      }
    }
  }
  // Windblown powder near the deck carries a low, broad wash of light.
  // Project the wash through the same pinhole as the solid geometry.
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i++) {
      const dir = camera(x, y, p.u, p.v).direction
      const distance = depth[i] || Infinity
      const k = i * 3
      if (distance > 15 && dir[1] < 0.25 && dir[1] > -0.38) {
        const lens = station.scene.data.camera.eye
        const t = Math.min(34, distance)
        const h = lens[1] + dir[1] * t
        const px = lens[0] + dir[0] * t
        const mist =
          clamp((distance - 15) * 0.048) *
          Math.exp(-0.17 * h * h) *
          clamp(1.31 - Math.abs(px + 2) * 0.145)
        const wisp =
          noise(dir[0] * 34 + dir[1] * 18, dir[1] * 55) * 0.31 + noise(dir[0] * 10, dir[1] * 22) * 0.7
        const wash = clamp(mist * (0.17 + 0.64 * wisp))
        const pool = clamp((rgb[k] - 136) * 0.012)
        rgb[k] = mixAir(214 + pool * 76, rgb[k], wash)
        rgb[k + 1] = mixAir(178 + pool * 61, rgb[k + 1], wash)
        rgb[k + 2] = mixAir(157 + pool * 48, rgb[k + 2], wash)
      }
    }
  flurries(rgb, p, station.scene.data.camera)
  return rgb
}

function mixAir(value: number, air: number, visibility: number) {
  return air + (value - air) * visibility
}

export function display(rgb: Float32Array, width: number, height: number) {
  const png = new PNG({ width, height })
  for (let i = 0; i < width * height; i++) {
    for (let k = 0; k < 3; k++) {
      const value = rgb[3 * i + k]
      if (!Number.isFinite(value)) throw new Error('Non-finite preview pixel ' + i)
      png.data[4 * i + k] = Math.min(255, Math.max(0, Math.round(value)))
    }
    png.data[i * 4 + 3] = 255
  }
  return png
}
