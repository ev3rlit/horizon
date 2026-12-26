/** What `foundation.scene.ts` must look like, computed on the CPU for every pixel: rays against
 * boxes, balls and the ground, and the same formulas as the shaders. */
import type { Camera, RenderWorld, Vec3 } from '../../src/host'
import { add, dot, normalize, rotate, scaleVector, subtract } from '../../src/scene/math'
import { constants } from './foundation.scene'

type Hit = Readonly<{ t: number; normal: Vec3; point: Vec3; local: Vec3; index: number; face: number }>

function hitBox(from: Vec3, ray: Vec3, half: number): Readonly<{ t: number; normal: Vec3 }> | null {
  let [near, far, axis] = [-Infinity, Infinity, 0]
  for (let i = 0; i < 3; i++) {
    const a = (-half - from[i]) / ray[i]
    const b = (half - from[i]) / ray[i]
    if (Math.min(a, b) > near) [near, axis] = [Math.min(a, b), i]
    far = Math.min(far, Math.max(a, b))
  }
  if (near > far || near <= 0) return null
  const normal = [0, 0, 0] as [number, number, number]
  normal[axis] = -Math.sign(ray[axis])
  return { t: near, normal }
}
function hitBall(from: Vec3, ray: Vec3, radius: number) {
  const b = dot(from, ray)
  const root = b * b - (dot(from, from) - radius * radius)
  const t = -b - Math.sqrt(root)
  return root < 0 || t <= 0 ? null : { t, normal: normalize(add(from, scaleVector(ray, t)), [0, 1, 0]) }
}
function hitGround(from: Vec3, ray: Vec3, half: number) {
  const t = -from[1] / ray[1]
  const [x, z] = [from[0] + ray[0] * t, from[2] + ray[2] * t]
  return t > 0 && Math.abs(x) <= half && Math.abs(z) <= half ? { t, normal: [0, 1, 0] as Vec3 } : null
}

const encode = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)
/** Colours go through 8-bit sRGB in the G-buffer, which changes dark ones by up to a percent. */
const stored = (v: number) => {
  const e = Math.round(encode(v) * 255) / 255
  return e <= 0.04045 ? e / 12.92 : ((e + 0.055) / 1.055) ** 2.4
}

export type Expected = Readonly<{
  width: number
  height: number
  /** Display encoded rgb. */
  color: Float32Array
  depth: Float32Array
  normal: Float32Array
  /** Current UV - previous UV. */
  motion: Float32Array
  /** Whether a neighbour shows another object or side, where a pixel centre decides little. */
  edge: Uint8Array
}>
export function expected(
  options: Readonly<{
    world: RenderWorld
    camera: Camera
    before?: Readonly<{ world: RenderWorld; camera: Camera }>
    size: readonly [number, number]
    sky: number
    haze: boolean
  }>,
): Expected {
  const { world, camera, size, sky } = options
  const [width, height] = size
  const count = width * height
  const result = {
    width,
    height,
    color: new Float32Array(count * 3),
    depth: new Float32Array(count),
    normal: new Float32Array(count * 3),
    motion: new Float32Array(count * 2),
    edge: new Uint8Array(count),
  }
  const tan = Math.tan(camera.fov / 2)
  const towardSun = scaleVector(normalize(constants.sun.direction), -1)
  const exposure = 1 / (1.2 * 16 * 16 * 125)
  const skyLight = scaleVector(constants.skyColor, sky)
  const shapes = world.instances.map((item) => {
    const q = item.rotation ?? [0, 0, 0, 1]
    const inverse = [-q[0], -q[1], -q[2], q[3]] as const
    return {
      item,
      q,
      inverse,
      from: rotate(inverse, subtract(camera.position, item.position)),
      surface: world.surfaces.find((surface) => surface.id === item.surface)!,
    }
  })
  const faces = new Int32Array(count).fill(-1)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = y * width + x
      const screen: Vec3 = [
        (((x + 0.5) / width) * 2 - 1) * tan * (width / height),
        (1 - ((y + 0.5) / height) * 2) * tan,
        -1,
      ]
      // Not a unit vector: t is then the distance along the view direction, which depth stores.
      const direction = rotate(camera.rotation, screen)
      const length = Math.hypot(...direction)
      const ray = scaleVector(direction, 1 / length)
      let best: Hit | null = null
      shapes.forEach(({ item, from, inverse, q }, index) => {
        const local = rotate(inverse, ray)
        const hit =
          item.mesh === 'box'
            ? hitBox(from, local, 0.6)
            : item.mesh === 'ball'
              ? hitBall(from, local, 0.6)
              : hitGround(from, local, 30)
        if (hit && (!best || hit.t < best.t))
          best = {
            t: hit.t,
            normal: rotate(q, hit.normal),
            point: add(camera.position, scaleVector(ray, hit.t)),
            local: add(from, scaleVector(local, hit.t)),
            index,
            // Only the sides of a box count as different places of one object.
            face: item.mesh === 'box' ? dot(hit.normal, [1, 2, 3]) + 3 : 0,
          }
      })
      let light: Vec3 = skyLight
      const hit = best as Hit | null
      if (hit) {
        const { surface, item } = shapes[hit.index]
        let albedo = (surface.baseColor as readonly number[]).slice(0, 3).map(Number)
        if (surface.program === 'checker') {
          const cell = Math.floor(hit.local[0] + 0.25) + Math.floor(hit.local[2] + 0.25)
          const dark = cell * 0.5 - Math.floor(cell * 0.5) >= 0.25
          if (dark) albedo = albedo.map((v) => v * 0.35)
          faces[at] = dark ? 1 : 2
        }
        const sun = (constants.sun.illuminance * Math.max(0, dot(hit.normal, towardSun))) / Math.PI
        const lit = albedo.map((v, i) => stored(v) * (sun * constants.sun.color[i] + skyLight[i]))
        const through = options.haze ? Math.exp(-constants.haze * hit.t) : 1
        light = lit.map((v, i) => v * through + skyLight[i] * (1 - through)) as unknown as Vec3
        result.depth[at] = camera.near / (hit.t / length)
        result.normal.set(hit.normal, at * 3)
        faces[at] += hit.index * 64 + hit.face * 4 + 3
        const { before } = options
        if (before) {
          const old = before.world.instances[hit.index].position
          const place = add(hit.point, subtract(old, item.position))
          const back = [-1, -1, -1, 1].map((s, i) => s * before.camera.rotation[i])
          const seen = rotate(
            back as unknown as Camera['rotation'],
            subtract(place, before.camera.position),
          )
          const u = (seen[0] / -seen[2] / tan / (width / height)) * 0.5 + 0.5
          const v = 0.5 - (seen[1] / -seen[2] / tan) * 0.5
          result.motion.set([(x + 0.5) / width - u, (y + 0.5) / height - v], at * 2)
        }
      }
      const exposed = light.map((v) => v * exposure)
      const l = exposed[0] * 0.2126 + exposed[1] * 0.7152 + exposed[2] * 0.0722
      const scale = (1 + l / 16) / (1 + l)
      result.color.set(
        exposed.map((v) => encode(Math.min(1, v * scale))),
        at * 3,
      )
    }
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const [i, j] = [x + dx, y + dy]
        if (i < 0 || j < 0 || i >= width || j >= height) continue
        if (faces[y * width + x] !== faces[j * width + i]) result.edge[y * width + x] = 1
      }
  return result
}
