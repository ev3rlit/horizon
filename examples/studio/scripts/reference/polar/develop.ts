// Display-only development of a completed path render. The first-hit
// coating modulates reflected radiance. It never tints visible emitters or
// feeds changes back into the Monte Carlo estimator.
import { pinhole } from '../../../../../packages/reference/src/camera'
import type { Image } from '../../../../../packages/reference/src/film'
import { at, dot, type Vec } from '../../../../../packages/reference/src/math'
import { materials, type Station } from '../../../polar-relay/reference/instances'
import { toSRGB } from './colour'
import { atmosphere, display, rim } from './study'
import { clamp, noise, sky, surface } from './surfaces'

const linear = (v: number) =>
  v <= 255 * 0.04045 ? v / (255 * 12.92) : ((v / 255 + 0.055) / 1.055) ** 2.4
const displayValue = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
const ice = [103, 179, 222]
const warmth = [0.37, 0, -0.23]
type Layer = 'radiance' | 'emission' | 'depth' | 'material' | 'normal'

export function develop(station: Station, read: (name: Layer) => Image) {
  const { width, height, rgb: total } = read('radiance')
  const size = width * height
  function layer(name: Layer) {
    const image = read(name)
    if (image.width !== width || image.height !== height)
      throw new Error('Mismatched ' + name + ' dimensions')
    return image.rgb
  }
  const depth = new Float64Array(size),
    paint = new Int16Array(size)
  function scalar(name: Layer, out: Float64Array | Int16Array) {
    const source = layer(name)
    for (let i = 0; i < size; i++) {
      const v = source[3 * i]
      out[i] = v
      if (out[i] !== v || !Number.isFinite(v)) throw new Error('Invalid surface at pixel ' + i)
    }
  }
  scalar('depth', depth)
  scalar('material', paint)
  const sample = { width, height, depth, u: 0.5, v: 0.5 }
  const emission = layer('emission'),
    normal = layer('normal')
  const { scene } = station
  const lights = scene.lights.map(({ radiance }) => ({
    n: 0,
    sx: 0,
    sy: 0,
    red: radiance[1] < 0.18 * radiance[0],
    flux: radiance[0],
  }))
  const camera = pinhole(scene.data.camera, width, height)
  const rgb = new Float32Array(3 * size)
  const env = scene.data.environment
  const neighbours = [-1, 1, -width, width, -width - 1, -width + 1, width - 1, width + 1]
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i++) {
      const k = 3 * i,
        id = paint[i],
        t = depth[i]
      if (t < 0 || (t === 0 ? id !== -1 : id < 0 || id >= materials.length + lights.length))
        throw new Error('Invalid surface at pixel ' + i)
      const ray = camera(x, y),
        d = ray.direction
      const ambient = sky(d[0], d[1])
      // Low-angle fill from the snow below the station, in view space.
      const lower = clamp((-d[1] - 0.03) * 6.5)
      const air = [ambient[0] + 10 * lower, ambient[1] + 10 * lower, ambient[2] + 13 * lower]
      const peak = Math.max(emission[k], emission[k + 1], emission[k + 2])
      const bright = peak > 1
      let visibility = 0,
        frost = 0,
        coat: Vec | undefined,
        up = 0
      let r = total[k] - emission[k],
        g = total[k + 1] - emission[k + 1],
        b = total[k + 2] - emission[k + 2]
      let weight = 1
      if (t > 0) {
        const [wx, wy, wz] = at(ray, t)
        const range = Math.hypot(0.32 * t, 0.947 * wz)
        const density =
          (range / 51.5) ** 2.32 * (0.9 + 0.2 * noise(wx * 0.084 + wy * 0.039, wz * 0.045)) +
          Math.max(0, -wy - 10) * 0.079 +
          0.28 * Math.exp(-Math.abs(wy) * 0.5) * clamp((range - 13) / 27)
        visibility = Math.exp(-density)
        if (id >= materials.length) {
          const spot = lights[id - materials.length]
          if (bright) {
            spot.sx += x
            spot.sy += y
            spot.n++
          }
        } else {
          const n: Vec = [normal[k], normal[k + 1], normal[k + 2]]
          const sign = dot(n, d) > 0 ? -1 : 1
          up = n[1] * sign
          if (materials[id] === 'steel' || materials[id] === 'iron' || materials[id] === 'zinc')
            frost = rim(sample, i, id, wx, wy, wz)
          coat = surface(materials[id], wx, wy, -wz, n[0] * sign, up, n[2] * sign, t)
          // A narrow cross-bilateral filter on reflected light only. Reject
          // silhouettes, unrelated finishes and normals across a crease.
          if (x > 0 && y > 0 && x < width - 1 && y < height - 1)
            for (const offset of neighbours) {
              const j = i + offset,
                q = 3 * j
              if (
                id !== paint[j] ||
                Math.abs(t - depth[j]) > t * 0.016 ||
                Math.abs(n[0] * normal[q] + n[1] * normal[q + 1] + n[2] * normal[q + 2]) < 0.98
              )
                continue
              const w = 0.43 / (1 + Math.abs(total[k + 1] - total[q + 1]) * 12)
              r += w * (total[q] - emission[q])
              g += w * (total[q + 1] - emission[q + 1])
              b += w * (total[q + 2] - emission[q + 2])
              weight += w
            }
        }
      } else if (emission[k] < Math.fround(env[0])) {
        // Partial coverage of the horizon. A subsample of a distant ground
        // plane must not punch a hole through the fog at a sky pixel.
        let near = Infinity
        for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy++)
          for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx++) {
            const z = depth[yy * width + xx]
            if (z > 0) near = Math.min(near, z)
          }
        visibility = clamp(1 - emission[k] / env[0]) * Math.exp(-(near * near) / 2600)
      }
      const reflected = [r, g, b]
      const color = coat ? scene.data.materials[id] : undefined
      // The diffuse calibration assumes an open sky above the deck. Let
      // the original radiance dominate unresolved borders and warm light.
      const warm = color ? clamp((r / (color[0] * env[0]) - b / (color[2] * env[2])) / (weight * 3)) : 0
      const blend = color ? (0.42 + 0.49 * clamp((weight - 1) * 0.7)) * (1 - 0.58 * warm) : 0
      for (let c = 0; c < 3; c++) {
        const base = color ? color[c] * env[c] * (0.86 + 0.075 * clamp(up)) : 1
        const tint = coat
          ? 1 - blend + blend * Math.min(3.6, linear(coat[c]) / Math.max(0.001, base))
          : 1
        const light = bright ? (emission[k + c] * (1.24 + 0.032 * peak)) / peak : emission[k + c]
        const balance = 1 + warm * warmth[c]
        const value = displayValue((Math.max(0, reflected[c]) * tint * balance) / weight + light)
        const a = bright ? 0.7 + 0.3 * visibility : visibility
        const film = value + Math.max(0, ice[c] - value) * frost * 0.84
        rgb[k + c] = air[c] + (film - air[c]) * a
      }
    }
  atmosphere(rgb, sample, station, lights, 1.68)
  diffuse(rgb, width, height)
  return toSRGB(display(rgb, width, height))
}

function diffuse(rgb: Float32Array, width: number, height: number) {
  // Subpixel optical spread on the final display buffer. This small filter
  // suppresses single-sample speckles without erasing wire silhouettes.
  const neighbour = 0.1
  const stride = 3 * width
  const tmp = new Float32Array(stride)
  for (let y = 0; y < height; y++) {
    const start = y * stride
    for (let x = 0; x < stride; x++) {
      const k = start + x
      tmp[x] =
        x < 3 || x + 3 >= stride ? rgb[k] : rgb[k] + neighbour * (rgb[k - 3] + rgb[k + 3] - 2 * rgb[k])
    }
    rgb.set(tmp, start)
  }
  for (let k = stride; k < rgb.length - stride; k++) {
    const x = k % stride
    const previous = k < stride * 2 ? rgb[x] : tmp[x]
    tmp[x] = rgb[k]
    rgb[k] += neighbour * (previous + rgb[k + stride] - 2 * rgb[k])
  }
}
