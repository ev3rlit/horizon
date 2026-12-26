/** A works yard on the bank of a stream: thousands of stones, concrete and steel, and lamps. */
import {
  axisRotation,
  boxMesh,
  lookAt,
  multiplyQuaternions,
  sphereMesh,
  type Camera,
  type Instance,
  type Light,
  type Mesh,
  type Quaternion,
  type RenderWorld,
  type Surface,
  type Vec3,
} from '@everlight/rendering/host'
import { bedAt, groundAt, land } from './ground'
import { concreteProps, paintedProps, steelProps, stones } from './props'

const turn = (angle: number, tilt = 0, roll = 0): Quaternion =>
  multiplyQuaternions(
    axisRotation([0, 1, 0], angle),
    multiplyQuaternions(axisRotation([1, 0, 0], tilt), axisRotation([0, 0, 1], roll)),
  )
/** Numbers in [0, 1) that are the same in every run (mulberry32). */
function numbers(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const paints = {
  blue: [0.03, 0.13, 0.3],
  red: [0.42, 0.035, 0.02],
  yellow: [0.62, 0.33, 0.02],
  green: [0.05, 0.16, 0.08],
  grey: [0.2, 0.21, 0.21],
} as const satisfies Record<string, Vec3>
const surfaces: readonly Surface[] = [
  ...['ground', 'stone', 'concrete', 'steel', 'rusty'].map((id) => ({ id, program: id })),
  ...Object.entries(paints).map(([id, color]) => ({
    ...{ id, program: 'paint', baseColor: [...color, 1] as const },
  })),
  { id: 'lit', program: 'glowing', baseColor: [0, 0, 0, 1], emissive: [52000, 40000, 25000] },
  { id: 'panel', program: 'glowing', baseColor: [0, 0, 0, 1], emissive: [7000, 7000, 6650] },
  { id: 'flame', program: 'glowing', baseColor: [0, 0, 0, 1], emissive: [17000, 7100, 2000] },
]

type Prop = readonly [mesh: string, surface: string, x: number, z: number, angle?: number, lift?: number]
/** Lift is the height above the ground, or above what lies below, m. */
const props: readonly Prop[] = [
  // Pipes by the water, stacked and strewn.
  ['pipe wide', 'concrete', -5.2, 0.6, 0.35],
  ['pipe wide', 'concrete', -7.05, -0.1, 0.35],
  ['pipe wide', 'concrete', -6.2, 0.2, 0.36, 1.62],
  ['pipe middle', 'concrete', -4.3, 3.0, 1.2],
  ['pipe with a socket', 'concrete', -1.4, 3.4, 1.75],
  ['pipe with a socket', 'concrete', -8.9, 2.7, 0.8],
  ['gutter', 'concrete', 0.9, 3.0, 0.5],
  ['box culvert', 'concrete', 6.4, 0.2, -0.5],
  ['barrier', 'concrete', -1.6, -4.6, 1.62],
  ['barrier', 'concrete', 1.0, -4.7, 1.55],
  ['barrier end', 'concrete', 2.95, -4.5, 1.4],
  ['kerb', 'concrete', 3.4, 2.3, 1.1],
  ['kerb', 'concrete', 3.78, 2.62, 0.7],
  ['kerb', 'concrete', 3.4, 2.4, 0.95, 0.25],
  ['slab', 'concrete', 2.2, -1.6, 0.12],
  ['slab', 'concrete', 2.25, -1.55, 0.16, 0.17],
  ['slab with lifting eyes', 'concrete', 2.1, -1.6, 0.4, 0.34],
  ['ballast block', 'concrete', 9.2, -1.8, 0.3],
  ['studded block', 'concrete', 9.0, -3.6, 0.1],
  ['studded block', 'concrete', 9.75, -3.6, 0.1],
  ['angled wall', 'concrete', -10.4, -2.4, 0.2],
  ['angled wall', 'concrete', -10.6, -3.5, 0.18],
  ['wall on a foot', 'concrete', -11.6, -5.6, 0.6],
  ['tetrapod', 'concrete', 10.4, 4.4, 0.4],
  ['tetrapod', 'concrete', 12.3, 3.5, 1.5],
  ['tetrapod', 'concrete', 12.0, 6.2, 2.6],
  ['dolos', 'concrete', 13.8, 5.0, 0.9],
  ['stairs', 'concrete', 7.6, -7.4, 2.4],
  ['bollard', 'concrete', -3.9, -6.9],
  ['bollard', 'concrete', -6.4, -6.6],
  ['bollard', 'concrete', -8.8, -6.0],
  ['shaft cone', 'concrete', -1.9, -1.1, 0, 0.5],
  ['shaft ring', 'concrete', -1.9, -1.1],
  ['shaft ring', 'concrete', -0.3, -2.4],
  ['trough', 'concrete', 5.4, -5.2, 0.4],
  ['sleeper', 'concrete', -5.4, -3.2, 1.3],
  ['sleeper', 'concrete', -5.3, -3.7, 1.38],
  ['sleeper', 'concrete', -5.4, -3.4, 1.05, 0.21],
  ['stepped footing', 'concrete', 4.6, -9.6, 0.4],
  ['girder', 'concrete', -13.6, -9.5, 1.1],
  // Steel.
  ['beam', 'rusty', -2.0, -9.4, 1.45],
  ['beam', 'rusty', -2.1, -10.0, 1.5],
  ['column on a plate', 'rusty', 6.2, -10.6, 0.4],
  ['channels', 'steel', 1.6, -7.2, 1.3],
  ['angle irons', 'rusty', 4.4, -7.4, 1.0],
  ['stack of tubes', 'steel', -8.4, -9.4, 1.25],
  ['bundle of bars', 'rusty', 5.2, 3.1, 1.0],
  ['rails', 'rusty', -14.8, -2.0, 0.2],
  ['bend with flanges', 'steel', 0.6, 0.4, 0.5],
  ['valve', 'rusty', 1.75, 0.9, 0.3],
  ['blind flange', 'steel', 0.1, 1.7, 0.2],
  ['gear', 'rusty', -0.9, 1.15, 0.6],
  ['ladder', 'steel', -10.0, 0.9, 1.9],
  ['corrugated sheet', 'steel', 11.2, -6.2, 0.6],
  ['bent sheet', 'rusty', 12.6, -4.6, 1.9],
  ['grating', 'steel', 3.4, 0.35, 0.8],
  ['manhole cover', 'rusty', -0.65, -1.2, 0.4],
  ['chain', 'rusty', 2.3, 1.95, 0.4],
  ['trestle', 'steel', 4.7, -2.7, 1.1],
  ['trestle', 'steel', 5.1, -1.5, 1.4],
  ['container', 'green', 12.4, -10.4, 2.9],
  ['tank', 'grey', -5.6, -12.4, 0.2],
  ['cable drum', 'rusty', 8.4, 2.4, 0.9],
  ['bucket', 'rusty', 1.35, 2.2, 0.7],
  ['floats', 'red', -3.4, 0.9, 0.3],
  // Under paint.
  ['drum', 'blue', 3.75, -3.55, 0.4],
  ['drum', 'red', 4.5, -4.0, 2.1],
  ['drum on its side', 'blue', 5.7, 1.95, 2.3],
  ['three drums', 'green', -11.9, 0.2, 0.4],
  ['canister', 'red', 2.85, 0.95, 0.5],
  ['canister', 'green', 2.5, -0.35, 2.2],
  ['gas cylinder', 'grey', -3.2, -3.0],
  ['gas cylinders', 'yellow', -3.55, -2.6, 0.7],
  ['small gas bottle', 'blue', 0.2, -0.7, 0.4],
  ['lamp post', 'grey', -4.4, -1.4, -0.5],
  ['lamp post', 'grey', 7.8, -4.9, -2.5],
  ['lamp post', 'grey', -11.4, 3.2, 0.4],
  ['floodlight', 'yellow', 5.0, 4.6, 0.93],
  ['lantern', 'red', 1.55, -1.25, 0.3, 0.57],
  ['lantern', 'red', -2.75, 4.2, 0.3],
]

const meshes: readonly Mesh[] = [
  ...land,
  ...stones,
  ...concreteProps,
  ...steelProps,
  ...paintedProps,
  sphereMesh('bulb', { radius: 1, segments: 24 }),
  boxMesh('panel', 1),
]
const sizeOf = new Map(
  meshes.map(({ id, positions }) => {
    let reach = 0
    for (let i = 0; i < positions.length; i += 3)
      reach = Math.max(reach, Math.hypot(positions[i], positions[i + 2]))
    return [id, reach]
  }),
)

const placed: readonly Instance[] = props.map(([mesh, surface, x, z, angle = 0, lift = 0], i) => ({
  ...{ id: `${mesh} ${i}`, mesh, surface, rotation: turn(angle) },
  position: [x, groundAt(x, z) + lift - (lift ? 0.012 : 0.02), z],
}))

/** Stones lie in the bed, in drifts on the land, and rarely in the yard. */
function scatter(count: number): readonly Instance[] {
  const next = numbers(2024)
  const taken = props.map(([mesh, , x, z]) => ({ x, z, reach: sizeOf.get(mesh)! }))
  const found: Instance[] = []
  const large: { x: number; z: number; reach: number }[] = []
  for (let tries = 0; found.length < count && tries < count * 40; tries++) {
    const r = 1.5 + 88 * next() ** 1.55
    const angle = next() * 2 * Math.PI
    const [x, z] = [r * Math.sin(angle), 5 - r * Math.cos(angle)]
    const inBed = bedAt(x, z)
    const inYard = Math.hypot(x, z + 3) < 10 ? 1 : 0
    // Many small ones and a few large ones, as rock breaks.
    const size = Math.min(0.09 * (1 - next()) ** (-1 / 1.75), 1.1 + r / 18) * (1 + r / 45)
    if (next() > (inYard && !inBed ? (size > 0.35 ? 0.04 : 0.2) : 0.35 + inBed)) continue
    const blocked = (item: { x: number; z: number; reach: number }) =>
      Math.hypot(item.x - x, item.z - z) < item.reach * 0.8 + size * 0.6
    if (taken.some(blocked) || large.some(blocked)) continue
    if (size > 0.45) large.push({ x, z, reach: size * 0.45 })
    const round = size < 1.5 && next() < inBed * 0.85 + 0.12
    const kinds = stones.filter(({ id }) => id.startsWith('cobble') === round)
    const flat = 0.62 + 0.3 * next()
    found.push({
      id: `stone ${found.length}`,
      mesh: kinds[Math.floor(next() * kinds.length)].id,
      surface: 'stone',
      position: [x, groundAt(x, z) + size * flat * (0.1 + 0.18 * next()), z],
      rotation: turn(next() * 6.283, (next() - 0.5) * 0.5, (next() - 0.5) * 0.5),
      scale: [size, size * flat, size * (0.75 + 0.35 * next())],
    })
  }
  return found
}

/** A place relative to a prop that has been put up. */
function on(index: number, offset: Vec3): Vec3 {
  const { position, rotation } = placed.filter(({ mesh }) => mesh === 'lamp post')[index]
  const [c, s] = [2 * rotation![3] ** 2 - 1, 2 * rotation![3] * rotation![1]]
  return [
    position[0] + offset[0] * c + offset[2] * s,
    position[1] + offset[1],
    position[2] - offset[0] * s + offset[2] * c,
  ]
}
const warm: Vec3 = [1, 0.72, 0.42]
const flame: Vec3 = [1, 0.42, 0.12]
const posts = [0, 1, 2].map((i) => on(i, [0.75, 4.08, 0]))
const lanterns = placed
  .filter(({ mesh }) => mesh === 'lantern')
  .map(({ position: [x, y, z] }): Vec3 => [x, y + 0.14, z])
const flood = placed.find(({ mesh }) => mesh === 'floodlight')!.position
const aim: Vec3 = [-0.77, -0.24, -0.58]
const panel: Vec3 = [flood[0] + aim[0] * 0.075, flood[1] + 1.88, flood[2] + aim[2] * 0.075]
/** A bare bulb that hangs in the culvert. */
const culvert: Vec3 = [6.4, groundAt(6.4, 0.2) + 1.18, 0.2]

const lamps: readonly Light[] = [
  ...posts.map((position, i): Light => ({
    ...{ kind: 'spot', id: `post ${i}`, position, direction: [0, -1, 0], color: warm },
    ...{ candela: 1500, range: 26, inner: 0.75, outer: 1.22, radius: 0.09 },
  })),
  ...lanterns.map((position, i): Light => ({
    ...{ kind: 'point', id: `lantern ${i}`, position, color: flame },
    ...{ candela: 34, range: 9, radius: 0.025 },
  })),
  {
    ...{ kind: 'point', id: 'culvert', position: culvert, color: [1, 0.8, 0.55] },
    ...{ candela: 130, range: 14, radius: 0.045 },
  },
  {
    ...{ kind: 'rectangle', id: 'flood', position: panel, direction: aim, right: [0.6, 0, -0.8] },
    ...{ width: 0.4, height: 0.25, color: [1, 1, 0.95], candela: 700, range: 32 },
  },
]
const glow = (id: string, position: Vec3, radius: number, surface: string): Instance => ({
  ...{ id, mesh: 'bulb', surface, position, scale: radius, castShadow: false },
})
const bulbs: readonly Instance[] = [
  ...posts.map((position, i) => glow(`post bulb ${i}`, position, 0.09, 'lit')),
  ...lanterns.map((position, i) => glow(`flame ${i}`, position, 0.025, 'flame')),
  glow('culvert bulb', culvert, 0.045, 'lit'),
  {
    ...{ id: 'panel', mesh: 'panel', surface: 'panel', position: panel, castShadow: false },
    ...{ rotation: lookAt([0, 0, 0], aim), scale: [0.4, 0.25, 0.004] },
  },
]

const instances: readonly Instance[] = [
  ...land.map(({ id }): Instance => ({ id, mesh: id, surface: 'ground', position: [0, 0, 0] })),
  ...placed,
  ...bulbs,
  ...scatter(4200),
]
/** Steel mirrors the yard from here, and the sky above it. */
const probes: RenderWorld['probes'] = [
  {
    ...{ id: 'yard', position: [1.4, groundAt(1.4, 2.4) + 1.3, 2.4] },
    ...{ minimum: [-14, -3, -14], maximum: [16, 9, 16], fade: 6 },
  },
]
const towards = (azimuth: number, elevation: number): Vec3 => [
  -Math.sin(azimuth) * Math.cos(elevation),
  -Math.sin(elevation),
  Math.cos(azimuth) * Math.cos(elevation),
]
const degrees = Math.PI / 180
/** The same yard under another light in the sky. Illuminances count above the air. */
const under = (
  id: string,
  light: Omit<Extract<Light, { kind: 'directional' }>, 'kind' | 'id'>,
): RenderWorld => ({
  ...{ id, revision: 1, meshes, textures: [], surfaces, instances, probes, environment: {} },
  lights: [{ kind: 'directional', id: 'sun', ...light }, ...lamps],
})
export const day = under('yard by day', {
  direction: towards(-97 * degrees, 17 * degrees),
  ...{ color: [1, 1, 1], illuminance: 128000 },
})
export const night = under('yard by night', {
  direction: towards(40 * degrees, 34 * degrees),
  ...{ color: [0.86, 0.94, 1], illuminance: 0.32 },
})
/** A camera that stands on the ground, `up` metres above it. */
export function camera(from: readonly [number, number, number], to: Vec3, fov: number): Camera {
  const position: Vec3 = [from[0], groundAt(from[0], from[2]) + from[1], from[2]]
  const target: Vec3 = [to[0], groundAt(to[0], to[2]) + to[1], to[2]]
  return { position, rotation: lookAt(position, target), fov, near: 0.05 }
}
