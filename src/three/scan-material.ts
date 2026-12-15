import type * as T from 'three/webgpu'
import { dot, float, int, mix, texture, vec2, vec3 } from 'three/tsl'
import type { ScanLayers, Tile } from './scan-pack'
type RGB = T.Node<'vec3'>
type V3 = RGB
type V2 = T.Node<'vec2'>
type Scalar = T.Node<'float'>
// Source JPEG colour is sRGB while normals and all mask channels are linear.
export function linearPigment(v: V3) {
  return v.mul(v.mul(v.mul(0.305306011).add(0.682171111)).add(0.012522878))
}

export function atlas(layers: ScanLayers, slice: Scalar, q: V2, gradients?: [V2, V2]) {
  const index = int(slice.add(0.5))
  const read = (map: T.Texture) => {
    const t = texture(map, q).depth(index)
    return gradients ? t.grad(...gradients) : t
  }
  const a = read(layers.albedo)
  const b = read(layers.normal)
  return {
    color: linearPigment(a.rgb),
    ao: a.a,
    vector: b.rgb.mul(2).sub(1),
    roughness: b.a,
    height: b.b,
  }
}

export function scanPlane(layers: ScanLayers, name: Tile, q: V2, gradients?: [V2, V2]) {
  const tile = atlas(layers, float(layers.layer(name)), vec2(q.x, q.y.negate()), gradients)
  const slope = tile.vector.xy
  return {
    ...tile,
    gradient: vec3(slope.x, 0, slope.y.negate()),
    value: dot(tile.color, vec3(0.2126, 0.7152, 0.0722)).sqrt(),
  }
}

const luminance = vec3(0.2126, 0.7152, 0.0722)
export type Finish = { tone: RGB; gradient: RGB; ao: Scalar; roughness: Scalar; height: Scalar }

// Normalize the scan around its own *linear* average, so a hand-painted
// oxide vein or the lee side of the snow line survives across all mips.
// A neutral midtone carries the current biome, not a fixed grey. Use the
// same approximate compression curve for the occasional very bright grain.
export function relative(layers: ScanLayers, name: Tile, color: RGB) {
  // Measured chart averages for the existing v1 desert library.
  const mesa: Partial<Record<Tile, number[]>> = {
    rock: [0.189367, 0.149687, 0.089912],
    sand: [0.245151, 0.1031, 0.048448],
    gravel: [0.15644, 0.072516, 0.047642],
    clay: [0.204859, 0.112588, 0.060723],
  }
  const mean = layers.info(name).average ?? mesa[name]
  const inverse = mean ? vec3(1 / mean[0], 1 / mean[1], 1 / mean[2]) : vec3(1)
  const tint = color.mul(inverse)
  const value = dot(tint, luminance)
  const pigment = mix(vec3(value), tint, 0.63)
  return pigment.mul(1.24).div(value.mul(0.24).add(1)).clamp(0.12, 3.6)
}
// In each projection, rotate the texture gradient into the surface's
// world basis. Normalize after the three projections and all layers mix.
export function bedrock(layers: ScanLayers, q: RGB, n: RGB, footprint?: [RGB, RGB]): Finish {
  const name = layers.region === 'highlands' ? 'lava' : 'rock'
  const g = n.mul(n)
  const power = g.mul(g)
  const axes = power.div(dot(power, vec3(1)).max(0.00001))
  const samples = (axis: (v: RGB) => V2): [V2, V2] | undefined =>
    footprint ? [axis(footprint[0]), axis(footprint[1])] : undefined
  const a = scanPlane(
    layers,
    name,
    q.zy,
    samples((v) => vec2(v.z, v.y.negate())),
  )
  const b = scanPlane(
    layers,
    name,
    vec2(q.x, q.z.negate()),
    samples((v) => v.xz),
  )
  const c = scanPlane(
    layers,
    name,
    q.xy,
    samples((v) => vec2(v.x, v.y.negate())),
  )
  const blend = (a: Scalar, b: Scalar, c: Scalar) => dot(axes, vec3(a, b, c))
  const tone = a.color.mul(axes.x).add(b.color.mul(axes.y)).add(c.color.mul(axes.z))
  const gradient = vec3(0, a.vector.y, a.vector.x)
    .mul(axes.x)
    .add(b.gradient.mul(axes.y))
    .add(vec3(c.vector.x, c.vector.y, 0).mul(axes.z))
  return {
    gradient,
    tone: relative(layers, name, tone),
    ao: blend(a.ao, b.ao, c.ao),
    roughness: blend(a.roughness, b.roughness, c.roughness),
    height: blend(a.height, b.height, c.height),
  }
}
