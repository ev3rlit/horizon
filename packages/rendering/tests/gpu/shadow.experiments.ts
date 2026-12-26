/** What the shadow tests draw. Tests know the same worlds and compute what must come out. */
import { cascadedShadows, contactShadows, localShadows, shadowMask } from '../../src/features'
import type { Light, Vec3 } from '../../src/host'
import { feature, module } from '../../src/index'
import type { Experiment, Frame } from './shadow.entry'
import { lampProbe, probe, shadowDocument } from './shadow.kit'
import { camera, crumbs, shapes, shapeWorld, toward, unit, type Shape } from './shadow.world'

const finest = { lod: 'finest' } as const
const still = (document: Experiment['document'], frame: Frame, take: readonly string[]): Experiment => ({
  document,
  frames: 2,
  at: () => frame,
  take: (at) => (at === 1 ? take : []),
})

/** Grids of points on the ground around the shapes, from near to far. */
export const grids = {
  near: { center: [0, 0, 0] as Vec3, width: 12 },
  middle: { center: [-10, 0, -20] as Vec3, width: 60 },
  far: { center: [10, 0, -60] as Vec3, width: 240 },
}
/** Angular radius of a sun whose penumbrae are easy to measure, rad. */
export const hazySun = 0.04
export const elevations = [3, 8, 20, 45, 80]
/** Towards a sun at an elevation in degrees. */
export const sunAt = (degrees: number): Vec3 => {
  const angle = (degrees * Math.PI) / 180
  return unit([-Math.cos(angle) * 0.8, Math.sin(angle), Math.cos(angle) * 0.6])
}

/** A camera that creeps, turns and rolls on. */
export const wander = (frame: number) => {
  const t = frame * 0.37
  return camera(
    [3.5 + frame * 0.0017, 3.2 + frame * 0.0011, 8 - frame * 0.0023],
    [-0.6 + 3 * Math.sin(t), 0.5 + Math.cos(t * 1.7), -1],
  )
}
export const wanderFrames = 24

/** The ball rolls between frame 5 and 20, while the camera walks 6 m. */
export const rolling = (frame: number): Frame => {
  const step = Math.min(Math.max(frame - 5, 0), 15)
  const moved: Shape[] = shapes.map((shape) =>
    shape.id === 'ball' ? { ...shape, center: [2.6 - step * 0.05, 0.7, 0.8 + step * 0.03] } : shape,
  )
  const walk = Math.min(frame, 30) * 0.2
  return {
    world: shapeWorld({ revision: 1 + step, shapes: moved, probe: grids.near }),
    camera: camera([3.5 - walk, 3.2, 8 - walk * 0.3], [-0.6 - walk, 0.5, -1]),
  }
}
export const rollingFrames = 40
/** Moves nothing, but the host cannot know that, so it draws every map again in every frame. */
const restless = feature(
  'test.restless',
  { category: 'debug', description: 'Makes every material count as animated.' },
  module('test.restless', {
    description: 'No movement.',
    fills: 'material.offset',
    uses: ['surface.types'],
    code: 'fn material_offset(input: VertexInput, time: f32) -> vec3f { return vec3f(0.0); }\n',
  }),
)
const layers = [0, 1, 2, 3].map((layer) => `shadow.cascades@${layer}`)

const picture = shadowDocument('picture', cascadedShadows(finest), shadowMask(), contactShadows(), probe)
const bare = shadowDocument('bare', cascadedShadows(finest), shadowMask(), probe)

/** Smaller than the default, because the tests read the whole atlas back. */
const atlas = { resolution: 2048 } as const
const lit = shadowDocument('lit', localShadows(atlas), lampProbe)
/** Each stands alone in the world. */
export const lamps = {
  point: {
    kind: 'point',
    id: 'point',
    position: [-1.4, 2.6, 2.2],
    color: [1, 0.85, 0.65],
    candela: 1200000,
    range: 40,
  },
  bulb: {
    kind: 'point',
    id: 'bulb',
    position: [-1.4, 2.6, 2.2],
    color: [1, 0.85, 0.65],
    candela: 1200000,
    range: 40,
    radius: 0.15,
  },
  spot: {
    kind: 'spot',
    id: 'spot',
    position: [-3, 5, 5],
    direction: unit([3.6, -5, -4.6]),
    color: [1, 0.95, 0.85],
    candela: 4000000,
    range: 40,
    inner: 0.45,
    outer: 0.6,
  },
} as const satisfies Record<string, Light>
/** More lamps than a small atlas has room for at the size they want. */
const crowd: Light[] = Array.from({ length: 12 }, (_, i) => ({
  kind: 'point',
  id: `lamp${i}`,
  position: [-6 + (i % 4) * 4, 1.6 + (i % 3) * 0.5, 3 - Math.floor(i / 4) * 5],
  color: [
    [1, 0.5, 0.3],
    [0.4, 0.7, 1],
    [0.6, 1, 0.5],
  ][i % 3] as unknown as Vec3,
  candela: 220000,
  range: 12,
  radius: 0.05,
}))

/** Glowing rectangles that shine down on the shapes: a panel and two tubes. */
export const panels = {
  panel: { width: 0.5, height: 0.35 },
  tube: { width: 0.6, height: 0.04 },
  /** Its penumbrae are wider than the filter goes. */
  long: { width: 1.2, height: 0.08 },
} as const
export const panelLamp = (name: keyof typeof panels) =>
  ({
    kind: 'rectangle',
    id: name,
    position: [-1.4, 2.6, 2.2],
    direction: unit([0.3, -1, -0.35]),
    right: [1, 0, 0.2],
    ...panels[name],
    color: [1, 0.9, 0.75],
    candela: 1200000,
    range: 40,
  }) as const satisfies Light

/** The ground that the camera looks at lies 1.8 km away towards the shade, below the bottom of the
 * maps of all near cascades and yet in their columns. */
export const valley = { center: [0, 0, 0] as Vec3, width: 1000 }
const over = camera(toward.map((v) => (v * 900) / toward[1]) as unknown as Vec3, [0, 0, 0])
const deep = shadowDocument('deep', cascadedShadows({ ...finest, distance: 3000 }), shadowMask(), probe)

/** Texels of about 0.2 m, which show nothing of the crumbs. */
const coarse = cascadedShadows({ ...finest, resolution: 512, nearest: 40 })
export const crumbCamera = camera([0.5, 1.3, 2.6], [0, 0, 0])

export const experiments: Readonly<Record<string, Experiment>> = {
  picture: {
    ...still(picture, { world: shapeWorld(), camera: camera() }, ['display.color', 'lighting.shadow']),
    size: [1280, 720],
  },
  ...Object.fromEntries(
    Object.entries(grids).flatMap(([name, grid]) => [
      [name, still(bare, { world: shapeWorld({ probe: grid }), camera: camera() }, ['test.probe'])],
      [
        `${name} hazy`,
        still(bare, { world: shapeWorld({ probe: grid, radius: hazySun }), camera: camera() }, [
          'test.probe',
        ]),
      ],
    ]),
  ),
  roof: still(
    bare,
    { world: shapeWorld({ shapes: [], roof: 0.5, probe: grids.near }), camera: camera() },
    ['test.probe'],
  ),
  valley: still(deep, { world: shapeWorld({ shapes: [], probe: valley }), camera: over }, [
    'test.probe',
  ]),
  'valley roofed': still(
    deep,
    { world: shapeWorld({ shapes: [], roof: 30, probe: valley }), camera: over },
    ['test.probe'],
  ),
  crumbs: {
    ...still(
      shadowDocument('crumbs', coarse, shadowMask(), contactShadows(), probe),
      { world: shapeWorld({ shapes: crumbs }), camera: crumbCamera },
      ['lighting.shadow', 'display.color'],
    ),
    size: [1280, 720],
  },
  ...Object.fromEntries(
    (Object.keys(panels) as (keyof typeof panels)[]).map((name) => [
      name,
      still(
        lit,
        { world: shapeWorld({ lamps: [panelLamp(name)], probe: grids.near }), camera: camera() },
        ['test.probe', 'display.color'],
      ),
    ]),
  ),
  'with mask': still(bare, { world: shapeWorld(), camera: camera() }, ['display.color']),
  'half mask': {
    ...still(bare, { world: shapeWorld(), camera: camera() }, ['display.color']),
    levers: { 'shadow.scale': 0.5 },
  },
  'without mask': still(
    shadowDocument('forward', cascadedShadows(finest), probe),
    { world: shapeWorld(), camera: camera() },
    ['display.color'],
  ),
  ...Object.fromEntries(
    Object.entries(lamps).map(([name, lamp]) => [
      name,
      still(lit, { world: shapeWorld({ lamps: [lamp], probe: grids.near }), camera: camera() }, [
        'test.probe',
        'display.color',
        'shadow.atlas',
      ]),
    ]),
  ),
  ...Object.fromEntries(
    [false, true].map((fresh) => [
      fresh ? 'lamp fresh' : 'lamp cached',
      {
        document: fresh ? shadowDocument('lit-fresh', localShadows(atlas), lampProbe, restless) : lit,
        frames: rollingFrames,
        at: (frame: number) => ({
          world: { ...rolling(frame).world, lights: [lamps.point] },
          camera: rolling(frame).camera,
        }),
        take: (frame: number) => (frame === rollingFrames - 1 ? ['shadow.atlas', 'test.probe'] : []),
      },
    ]),
  ),
  crowd: {
    document: shadowDocument(
      'crowd',
      localShadows({ resolution: 1024, largest: 512, smallest: 64 }),
      lampProbe,
    ),
    size: [1280, 720],
    frames: 16,
    at: () => ({ world: shapeWorld({ lamps: crowd }), camera: camera() }),
    take: (frame) => (frame === 15 ? ['display.color', 'shadow.atlas'] : []),
  },
  ...Object.fromEntries(
    elevations.map((degrees) => [
      `plain ${degrees}`,
      still(
        bare,
        {
          world: shapeWorld({ shapes: [], toward: sunAt(degrees), probe: grids.far }),
          camera: camera(),
        },
        ['lighting.shadow', 'test.probe', 'scene.depth'],
      ),
    ]),
  ),
  ...Object.fromEntries(
    [false, true].map((soft) => [
      soft ? 'wander soft' : 'wander',
      {
        document: shadowDocument('wander', cascadedShadows({ ...finest, rotate: false, soft }), probe),
        frames: wanderFrames,
        at: (frame: number) => ({
          world: shapeWorld({ probe: { center: [0, 0, 0], width: 8 } }),
          camera: wander(frame),
        }),
        take: () => ['test.probe'],
      },
    ]),
  ),
  cached: {
    document: shadowDocument('cached', cascadedShadows({ ...finest, interval: 4 }), shadowMask(), probe),
    frames: rollingFrames,
    at: rolling,
    take: (frame) => (frame === rollingFrames - 1 ? [...layers, 'display.color'] : []),
  },
  fresh: {
    document: shadowDocument(
      'fresh',
      cascadedShadows({ ...finest, interval: 1, cache: false }),
      shadowMask(),
      probe,
      restless,
    ),
    frames: rollingFrames,
    at: rolling,
    take: (frame) => (frame === rollingFrames - 1 ? [...layers, 'display.color'] : []),
  },
}
