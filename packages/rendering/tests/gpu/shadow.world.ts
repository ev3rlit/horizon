/** Shapes whose shadows can be computed exactly, and the ray caster that does it. */
import {
  axisRotation,
  boxMesh,
  lookAt,
  planeMesh,
  sphereMesh,
  type Camera,
  type Instance,
  type Light,
  type Quaternion,
  type RenderWorld,
  type TextureData,
  type Vec3,
} from '../../src/host'
import { cross, rotate } from '../../src/scene/math'

export type Shape =
  | Readonly<{ kind: 'box'; id: string; center: Vec3; size: Vec3; rotation?: Quaternion }>
  | Readonly<{ kind: 'ball'; id: string; center: Vec3; radius: number }>
  /** An upright square that a round hole pattern cuts. It faces along z before its rotation. */
  | Readonly<{ kind: 'leaf'; id: string; center: Vec3; size: number; rotation?: Quaternion }>

const conjugate = ([x, y, z, w]: Quaternion): Quaternion => [-x, -y, -z, w]
const inside = (shape: Shape, p: Vec3): Vec3 => {
  const local: Vec3 = [p[0] - shape.center[0], p[1] - shape.center[1], p[2] - shape.center[2]]
  return 'rotation' in shape && shape.rotation ? rotate(conjugate(shape.rotation), local) : local
}
const turned = (shape: Shape, d: Vec3): Vec3 =>
  'rotation' in shape && shape.rotation ? rotate(conjugate(shape.rotation), d) : d

/** Whether a leaf has a hole at a place from 0 to 1. */
export const leafHole = (u: number, v: number): boolean =>
  Math.hypot(((u * 4) % 1) - 0.5, ((v * 4) % 1) - 0.5) < 0.32

/** Distance along a ray at which a shape begins, or null. From inside it is where the shape ends. */
export function hit(shape: Shape, from: Vec3, direction: Vec3): number | null {
  const p = inside(shape, from)
  const d = turned(shape, direction)
  if (shape.kind === 'ball') {
    const b = p[0] * d[0] + p[1] * d[1] + p[2] * d[2]
    const c = p[0] ** 2 + p[1] ** 2 + p[2] ** 2 - shape.radius ** 2
    const root = b * b - c
    if (root < 0) return null
    const [near, far] = [-b - Math.sqrt(root), -b + Math.sqrt(root)]
    if (far <= 1e-6) return null
    return near > 1e-6 ? near : far
  }
  if (shape.kind === 'leaf') {
    const t = -p[2] / d[2]
    const u = (p[0] + d[0] * t) / shape.size + 0.5
    const v = 0.5 - (p[1] + d[1] * t) / shape.size
    if (!(t > 1e-6) || u < 0 || u > 1 || v < 0 || v > 1 || leafHole(u, v)) return null
    return t
  }
  let [near, far] = [-Infinity, Infinity]
  for (let i = 0; i < 3; i++) {
    const [a, b] = [(-shape.size[i] / 2 - p[i]) / d[i], (shape.size[i] / 2 - p[i]) / d[i]]
    near = Math.max(near, Math.min(a, b))
    far = Math.min(far, Math.max(a, b))
  }
  if (near >= far || far <= 1e-6) return null
  return near > 1e-6 ? near : far
}
/** Share of a disc of directions around `toward` that no shape hides from a point. */
export function visibility(
  shapes: readonly Shape[],
  p: Vec3,
  toward: Vec3,
  radius: number,
  rays = 64,
): number {
  const side = Math.hypot(toward[0], toward[2])
  const right: Vec3 = [toward[2] / side, 0, -toward[0] / side]
  const up: Vec3 = [
    toward[1] * right[2],
    toward[2] * right[0] - toward[0] * right[2],
    -toward[1] * right[0],
  ]
  let open = 0
  for (let k = 0; k < rays; k++) {
    const r = Math.tan(radius) * Math.sqrt((k + 0.5) / rays)
    const [a, b] = [r * Math.cos(k * 2.39996323), r * Math.sin(k * 2.39996323)]
    const d = toward.map((v, i) => v + right[i] * a + up[i] * b) as unknown as Vec3
    const length = Math.hypot(...d)
    const ray = d.map((v) => v / length) as unknown as Vec3
    if (!shapes.some((shape) => hit(shape, p, ray) !== null)) open++
  }
  return open / rays
}

/** Distance to the first shape along a ray, or infinity. */
export const firstHit = (shapes: readonly Shape[], from: Vec3, direction: Vec3): number =>
  Math.min(...shapes.map((shape) => hit(shape, from, direction) ?? Infinity))

/** Share of a glowing rectangle that no shape hides from a point. */
export function panelVisibility(
  shapes: readonly Shape[],
  p: Vec3,
  lamp: Extract<Light, { kind: 'rectangle' }>,
  rays = 12,
): number {
  const normal = unit(lamp.direction)
  const along = lamp.right.reduce((sum, v, i) => sum + v * normal[i], 0)
  const right = unit(lamp.right.map((v, i) => v - normal[i] * along) as unknown as Vec3)
  const up = cross(right, normal)
  let open = 0
  for (let i = 0; i < rays; i++)
    for (let j = 0; j < rays; j++) {
      const [a, b] = [((i + 0.5) / rays - 0.5) * lamp.width, ((j + 0.5) / rays - 0.5) * lamp.height]
      const to = lamp.position.map((v, k) => v + right[k] * a + up[k] * b - p[k]) as unknown as Vec3
      if (firstHit(shapes, p, unit(to)) >= Math.hypot(...to)) open++
    }
  return open / rays ** 2
}
/** Share of a glowing ball that no shape hides from a point. */
export function lampVisibility(
  shapes: readonly Shape[],
  p: Vec3,
  lamp: Readonly<{ position: Vec3; radius?: number }>,
  rays = 64,
): number {
  const to = lamp.position.map((v, i) => v - p[i]) as unknown as Vec3
  const away = Math.hypot(...to)
  const toward = unit(to)
  const side = Math.hypot(toward[0], toward[2])
  const right: Vec3 = [toward[2] / side, 0, -toward[0] / side]
  const up: Vec3 = [
    toward[1] * right[2],
    toward[2] * right[0] - toward[0] * right[2],
    -toward[1] * right[0],
  ]
  const count = lamp.radius ? rays : 1
  let open = 0
  for (let k = 0; k < count; k++) {
    const r = (lamp.radius ?? 0) * Math.sqrt((k + 0.5) / count)
    const [a, b] = [r * Math.cos(k * 2.39996323), r * Math.sin(k * 2.39996323)]
    const target = to.map((v, i) => v + right[i] * a + up[i] * b) as unknown as Vec3
    const ray = unit(target)
    const blocked = shapes.some((shape) => {
      const at = hit(shape, p, ray)
      return at !== null && at < away
    })
    if (!blocked) open++
  }
  return open / count
}

export const unit = (v: Vec3): Vec3 => {
  const length = Math.hypot(...v)
  return [v[0] / length, v[1] / length, v[2] / length]
}
/** Towards the sun, about 30 degrees above the horizon. */
export const toward = unit([-0.8, 0.5, 0.3])

export const shapes: readonly Shape[] = [
  {
    kind: 'box',
    id: 'crate',
    center: [0, 0.75, 0],
    size: [1.5, 1.5, 1.5],
    rotation: axisRotation([0, 1, 0], 0.5),
  },
  { kind: 'ball', id: 'ball', center: [2.6, 0.7, 0.8], radius: 0.7 },
  { kind: 'box', id: 'pole', center: [-2.6, 1.5, -0.6], size: [0.08, 3, 0.08] },
  {
    kind: 'box',
    id: 'plank',
    center: [-0.6, 2.4, -2.6],
    size: [3.4, 0.1, 0.5],
    rotation: axisRotation([0, 1, 0], 0.3),
  },
  {
    kind: 'leaf',
    id: 'leaf',
    center: [-4.6, 1.1, 0.4],
    size: 2,
    rotation: axisRotation([0, 1, 0], 0.7),
  },
  { kind: 'box', id: 'tower', center: [14, 10, -30], size: [4, 20, 4] },
  {
    kind: 'box',
    id: 'wall',
    center: [-18, 2, -24],
    size: [16, 4, 0.6],
    rotation: axisRotation([0, 1, 0], 0.2),
  },
]

const holes = (): TextureData => {
  const size = 256
  const pixels = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const hole = leafHole((x + 0.5) / size, (y + 0.5) / size)
      pixels.set([70, 120, 40, hole ? 0 : 255], (y * size + x) * 4)
    }
  return { id: 'holes', width: size, height: size, encoding: 'color', pixels }
}
const texture = holes()
const meshes = [
  boxMesh('box', 1),
  sphereMesh('ball', { radius: 1, segments: 128 }),
  boxMesh('leaf', [1, 1, 1e-5]),
  planeMesh('ground', { width: 1200, depth: 1200 }),
]
export const instanceOf = (shape: Shape, move: Vec3 = [0, 0, 0]): Instance => ({
  id: shape.id,
  mesh: shape.kind,
  surface: shape.kind === 'leaf' ? 'leaf' : shape.kind === 'ball' ? 'clay' : 'chalk',
  position: shape.center.map((v, i) => v + move[i]) as unknown as Vec3,
  ...('rotation' in shape && shape.rotation && { rotation: shape.rotation }),
  scale:
    shape.kind === 'ball'
      ? shape.radius
      : shape.kind === 'leaf'
        ? [shape.size, shape.size, 1]
        : shape.size,
})

/** The shapes on a wide plain. `probe` places the grid of points. */
export const shapeWorld = (
  options: Partial<
    Readonly<{
      revision: number
      shapes: readonly Shape[]
      toward: Vec3
      radius: number
      /** Height of a sheet as wide as the plain, m. */
      roof: number
      probe: Readonly<{ center: Vec3; width: number }>
      /** Instead of the sun. */
      lamps: readonly Light[]
    }>
  > = {},
): RenderWorld => {
  const sun = options.toward ?? toward
  const { center, width } = options.probe ?? { center: [0, 0, 0] as Vec3, width: 12 }
  return {
    id: 'shapes',
    revision: options.revision ?? 1,
    meshes,
    textures: [texture],
    surfaces: [
      { id: 'ground', program: 'stone', baseColor: [0.42, 0.4, 0.37, 1], roughness: 0.9, metallic: 0 },
      { id: 'chalk', program: 'stone', baseColor: [0.75, 0.73, 0.7, 1], roughness: 0.8, metallic: 0 },
      { id: 'clay', program: 'stone', baseColor: [0.7, 0.35, 0.22, 1], roughness: 0.8, metallic: 0 },
      {
        id: 'leaf',
        program: 'leaf',
        roughness: 0.8,
        metallic: 0,
        alphaCutoff: 0.5,
        textures: { baseColor: 'holes' },
      },
    ],
    instances: [
      { id: 'ground', mesh: 'ground', surface: 'ground', position: [0, 0, 0] },
      ...(options.shapes ?? shapes).map((shape) => instanceOf(shape)),
      ...(options.roof === undefined
        ? []
        : [{ id: 'roof', mesh: 'ground', surface: 'chalk', position: [0, options.roof, 0] as Vec3 }]),
    ],
    lights: options.lamps ?? [
      {
        kind: 'directional',
        id: 'sun',
        direction: [-sun[0], -sun[1], -sun[2]],
        color: [1, 0.94, 0.84],
        illuminance: 1e5,
        ...(options.radius !== undefined && { angularRadius: options.radius }),
      },
    ],
    environment: {
      'probe.center': center,
      'probe.across': [width, 0, 0],
      'probe.along': [0, 0, width],
    },
  }
}
export const camera = (from: Vec3 = [3.5, 3.2, 8], to: Vec3 = [-0.6, 0.5, -1]): Camera => ({
  position: from,
  rotation: lookAt(from, to),
  fov: 0.85,
  near: 0.1,
})

/** Small things on the ground, and a sheet and a rail that hang just above it. */
export const crumbs: readonly Shape[] = [
  ...Array.from({ length: 14 }, (_, i): Shape => {
    const size: Vec3 = [0.05 + (i % 3) * 0.04, 0.03 + (i % 4) * 0.02, 0.05 + (i % 5) * 0.02]
    return {
      kind: 'box',
      id: `crumb${i}`,
      center: [-0.9 + (i % 5) * 0.42, size[1] / 2, -0.7 + Math.floor(i / 5) * 0.45],
      size,
      rotation: axisRotation([0, 1, 0], i * 0.7),
    }
  }),
  { kind: 'leaf', id: 'sheet', center: [-0.2, 0.62, 0.62], size: 1 },
  { kind: 'box', id: 'rail', center: [0.9, 0.16, 0.5], size: [0.5, 0.02, 0.02] },
]

/** Pixels of the ground that rays find in the shadow of something within half a contact ray, and
 * pixels that nothing hides. Neither kind has another kind of pixel beside it. */
export function contactReference(things: readonly Shape[], view: Camera, size = [1280, 720]) {
  const [width, height] = size
  const kinds = new Uint8Array(width * height)
  const tall = Math.tan(view.fov / 2)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [a, b] = [((x + 0.5) / width) * 2 - 1, 1 - ((y + 0.5) / height) * 2]
      const ray = unit(rotate(view.rotation, [(a * tall * width) / height, b * tall, -1]))
      const away = -view.position[1] / ray[1]
      if (!(away > 0) || away > 30 || firstHit(things, view.position, ray) < away) continue
      const p = ray.map((v, i) => (i === 1 ? 0 : view.position[i] + v * away)) as unknown as Vec3
      const hidden = firstHit(things, p, toward)
      kinds[y * width + x] = hidden === Infinity ? 2 : hidden < 0.15 ? 1 : 3
    }
  const pure = (kind: number) =>
    Array.from(kinds.keys()).filter((i) => {
      if (kinds[i] !== kind) return false
      const [x, y] = [i % width, Math.floor(i / width)]
      if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) return false
      return [-1, 0, 1].every((dy) => [-1, 0, 1].every((dx) => kinds[i + dy * width + dx] === kind))
    })
  return { near: pure(1), open: pure(2) }
}
