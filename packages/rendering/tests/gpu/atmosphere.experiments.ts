/** What the sky, cloud and fog tests draw. An experiment is made in the page from plain settings. */
import {
  atmosphere,
  cloudDome,
  cloudHost,
  cloudLayer,
  cloudShadows,
  cloudView,
  bilinearResolve,
  frame,
  groundFog,
  imageBasedLighting,
  lightingSlots,
  mediumMarch,
  present,
  skyBackground,
  skyComposite,
  skySlots,
  terrainSlots,
  toneMapping,
} from '../../src/features'
import { lookAt, sceneHost, type Camera, type RenderWorld, type Vec3 } from '../../src/host'
import {
  extent,
  feature,
  module,
  pass,
  render,
  texture,
  wgsl,
  write,
  type DocumentPart,
} from '../../src/index'
import { lobes } from '../../src/features/cloud/march'
import type { Experiment } from './atmosphere.entry'

export type Settings = Readonly<Record<string, number | string | boolean>>
const degree = Math.PI / 180

/** Hills that a full-screen draw finds along each ray, lit by whatever the slots say. Posts, 40 m
 * apart, give them hard edges. */
export const land = (tall: number, posts = false) =>
  feature(
    'test.land',
    { category: 'geometry', description: 'Ground without meshes.' },
    module('test.height', {
      description: 'Height of the hills.',
      code: wgsl`
        fn test_height(p: vec2f) -> f32 {
          let at = (vec2f(view.cell.xz) * 1024.0 + view.origin.xz + p) / 400.0;
          let hills = sin(at.x + 1.3 * sin(0.7 * at.y)) * cos(0.9 * at.y) * 0.5 + 0.5;
          return hills * hills * ${tall.toFixed(1)};
        }
      `,
    }),
    pass.raster('test.land', {
      writes: [write('scene.color', { as: 'color', stage: 'lighting' })],
      depth: { resource: 'scene.depth', stage: 'opaque', clear: 0 },
      program: {
        uses: [
          ...['test.height', 'frame.position', 'sun.light', 'sun.radiance', 'cloud.transmittance'],
          'sky.irradiance',
        ],
        code: wgsl`
          struct Found { @builtin(frag_depth) depth: f32, @location(0) color: vec4f }
          fn above(p: vec3f) -> f32 {
            let ground = p.y + f32(view.cell.y) * 1024.0 + view.origin.y - test_height(p.xz);
            ${
              posts
                ? wgsl`
                    let side = post(p.xz);
                    return min(ground, max(length(side) - 1.5, ground - 30.0));`
                : 'return ground;'
            }
          }
          /** Way from the nearest post. */
          fn post(p: vec2f) -> vec2f {
            let at = (vec2f(view.cell.xz) * 1024.0 + view.origin.xz + p) / 40.0;
            return (fract(at) - 0.5) * 40.0;
          }
          @fragment
          fn fragment(in: Screen) -> Found {
            let ray = frame_ray(in.uv);
            var t = 0.1;
            var gap = above(ray * t);
            for (var i = 0; i < 400 && gap > 0.0005 * t && t < 60000.0; i++) {
              t += ${tall > 0 ? 'max(gap * 0.6, 0.002 * t)' : 'gap / max(-ray.y, 1e-4)'};
              gap = above(ray * t);
            }
            if (gap > 0.0005 * t || t >= 60000.0) { discard; }
            let p = ray * t;
            let e = max(0.001 * t, 0.05);
            var n = normalize(vec3f(test_height(p.xz - vec2f(e, 0.0)) - test_height(p.xz + vec2f(e, 0.0)),
              2.0 * e, test_height(p.xz - vec2f(0.0, e)) - test_height(p.xz + vec2f(0.0, e))));
            if (${String(posts)} && length(post(p.xz)) < 1.6) { n = normalize(vec3f(post(p.xz), 0.0).xzy); }
            let light = sun_radiance(p) * (max(dot(n, sun_toward()), 0.0) * cloud_transmittance(p))
              + sky_irradiance(n);
            return Found(view.near / (t * dot(ray, view.forward)),
              vec4f(light * vec3f(0.12, 0.14, 0.07) / 3.14159265, 1.0));
          }
        `,
      },
    }),
  )

const testGround = feature(
  'test.ground',
  { category: 'geometry', description: 'Tells the fog where the hills are.' },
  module('test.ground', {
    description: 'Height of the hills.',
    fills: 'terrain.height',
    uses: ['test.height'],
    code: wgsl`
      fn terrain_height(p: vec2f) -> f32 {
        return test_height(p) - f32(view.cell.y) * 1024.0 - view.origin.y;
      }
    `,
  }),
)
const pick = <T extends object>(settings: Settings, prefix: string) =>
  Object.fromEntries(
    Object.entries(settings).flatMap(([key, value]) =>
      key.startsWith(prefix) ? [[key.slice(prefix.length), value]] : [],
    ),
  ) as T

/** Table of the sky: x from the sun to the opposite side, y from the zenith to straight down. */
export const skyTable = { width: 24, height: 48 } as const
export const heights = [0, 1000, 5000, 20000, 60000, 150000] as const

const skyNumbers = feature(
  'test.numbers',
  { category: 'debug', description: 'Values of the sky for known directions and heights.' },
  texture('test.sky', { format: 'rgba32float', size: extent.fixed(skyTable.width, skyTable.height) }),
  pass.image('test.sky', {
    effect: true,
    writes: [write('test.sky', { as: 'light' })],
    program: {
      uses: ['sky.radiance', 'sun.light'],
      code: wgsl`
        fn kernel(id: vec3u) -> Out {
          let at = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy) * 3.14159265;
          let level = vec3f(normalize(sun_toward().xz + vec2f(1e-9, 0.0)), 0.0).xzy;
          let aside = vec3f(-level.z, 0.0, level.x);
          let around = level * cos(at.x) + aside * sin(at.x);
          return Out(vec4f(sky_radiance(around * sin(at.y) + vec3f(0.0, cos(at.y), 0.0), 0.0), 1.0));
        }
      `,
    },
  }),
  texture('test.sun', { format: 'rgba32float', size: extent.fixed(heights.length, 2) }),
  pass.image('test.sun', {
    effect: true,
    writes: [write('test.sun', { as: 'light' })],
    program: {
      uses: ['sun.radiance', 'sky.planet', 'sky.ambient'],
      code: wgsl`
        fn kernel(id: vec3u) -> Out {
          if (id.y == 1u) { return Out(vec4f(sky_ambient(1.0 - 2.0 * f32(id.x)), 1.0)); }
          let heights = array<f32, ${heights.length}>(${heights.map((h) => h.toFixed(1)).join(', ')});
          return Out(vec4f(sun_radiance(vec3f(0.0, heights[id.x] - planet_eye(), 0.0)), 1.0));
        }
      `,
    },
  }),
)

/** Directions to clouds: x around from the sun, y from 80 degrees above the horizon down to 8. */
export const cloudTable = { width: 32, height: 16 } as const
const probe = (id: string, uses: readonly string[], code: string) => [
  texture(id, { format: 'rgba32float', size: extent.fixed(cloudTable.width, cloudTable.height) }),
  pass.image(id, { effect: true, writes: [write(id, { as: 'found' })], program: { uses, code } }),
]
const cloudRay = wgsl`
  fn cloud_table_ray(id: vec3u) -> vec3f {
    let around = (f32(id.x) + 0.5) / 32.0 * 6.28318531;
    let up = mix(1.4, 0.14, (f32(id.y) + 0.5) / 16.0);
    return vec3f(cos(up) * cos(around), sin(up), cos(up) * sin(around));
  }
`
/** The march of the engine beside one with short even steps, and the map of the shadows beside
 * integrals along the rays of the sun. */
const cloudNumbers = feature(
  'test.clouds',
  { category: 'debug', description: 'Clouds for known directions and places.' },
  ...probe(
    'test.march',
    ['cloud.march'],
    wgsl`
      ${cloudRay}
      fn kernel(id: vec3u) -> Out {
        var light = 0.0;
        var through = 0.0;
        for (var i = 0; i < 16; i++) {
          let seen = cloud_march(cloud_table_ray(id), 60000.0, (f32(i) + 0.5) / 16.0, 10.0, 0.02, 300, 0.001);
          light += seen.light.g / 16.0;
          through += seen.through / 16.0;
        }
        return Out(vec4f(light, through, 0.0, 1.0));
      }
    `,
  ),
  ...probe(
    'test.brute',
    ['cloud.march', 'cloud.density', 'cloud.layer', 'cloud.light'],
    wgsl`
      ${cloudRay}
      fn toward_sun(p: vec3f) -> f32 {
        let way = max(u.cloud_top - p.y, 0.0) / sun_toward().y;
        var sum = 0.0;
        for (var i = 0; i < 100; i++) {
          // Short steps near the place, where the shapes matter most.
          let a = f32(i) / 100.0;
          let b = f32(i + 1) / 100.0;
          let t = way * 0.5 * (a * a + b * b);
          sum += cloud_density(p + sun_toward() * t, 10.0) * way * (b * b - a * a);
        }
        return sum * u.cloud_extinction;
      }
      fn kernel(id: vec3u) -> Out {
        let ray = cloud_table_ray(id);
        let span = cloud_span(ray);
        let to = min(span.y, 60000.0);
        const steps = 1500;
        let width = (to - span.x) / f32(steps);
        let phase = cloud_phase(dot(ray, sun_toward()), vec3f(${lobes.map((l) => l.forward).join(', ')}))
          * vec3f(${lobes.map((l) => l.strength).join(', ')});
        let weaker = vec3f(${lobes.map((l) => l.extinction).join(', ')});
        var depth = 0.0;
        var light = 0.0;
        for (var i = 0; i < steps && width > 0.0; i++) {
          let t = span.x + (f32(i) + 0.5) * width;
          let p = cloud_place(ray * t);
          let part = cloud_density(p, t * 0.001) * u.cloud_extinction * width;
          if (part <= 0.0) { continue; }
          if (depth < 100.0) {
            let left = exp(-weaker * (depth + 0.5 * part)) * exp(-weaker * toward_sun(p));
            light += sun_unattenuated().g * dot(phase, left) * part;
          }
          depth += part;
        }
        return Out(vec4f(light, exp(-depth), 0.0, 1.0));
      }
    `,
  ),
  ...probe(
    'test.shadow',
    ['cloud.depth', 'cloud.density', 'cloud.layer', 'sun.light'],
    wgsl`
      fn kernel(id: vec3u) -> Out {
        // Heights from the lower side of the layer to near its top, over places that do not repeat.
        let p = vec3f(fract(f32(id.x * 16u + id.y) * 0.61803399) * 30000.0 - 15000.0,
          mix(u.cloud_bottom, u.cloud_top, f32(id.y) / 16.0),
          fract(f32(id.x * 16u + id.y) * 0.7548777) * 30000.0 - 15000.0);
        let way = (u.cloud_top - p.y) / sun_toward().y;
        var sum = 0.0;
        for (var i = 0; i < 1000; i++) {
          sum += cloud_density(p + sun_toward() * (way * (f32(i) + 0.5) / 1000.0), 10.0);
        }
        return Out(vec4f(cloud_depth(p), sum * way / 1000.0 * u.cloud_extinction, p.y, 1.0));
      }
    `,
  ),
)
/** The shadow on level ground along a line, one place every 10 m, beside integrals along the rays of
 * the sun. */
const cloudEdges = feature(
  'test.edges',
  { category: 'debug', description: 'Shadows of clouds along a line.' },
  ...probe(
    'test.edge',
    ['cloud.transmittance', 'cloud.density', 'cloud.layer', 'sun.light'],
    wgsl`
      fn kernel(id: vec3u) -> Out {
        let p = vec3f(f32(id.y * 32u + id.x) * 10.0 - 2560.0, -planet_eye(), 700.0);
        let start = u.cloud_bottom / sun_toward().y;
        let way = (u.cloud_top - u.cloud_bottom) / sun_toward().y;
        var sum = 0.0;
        for (var i = 0; i < 1000; i++) {
          sum += cloud_density(cloud_place(p + sun_toward() * (start + way * (f32(i) + 0.5) / 1000.0)), 10.0);
        }
        return Out(vec4f(cloud_transmittance(p), exp(-sum * way / 1000.0 * u.cloud_extinction), 0.0, 1.0));
      }
    `,
  ),
)
/** A cloud without shape that fills its layer. */
const fullLayer = feature(
  'test.full',
  { category: 'sky', description: 'Clouds of the same density everywhere.' },
  ...(
    [
      ['coverage', 'p: vec2f', '1.0'],
      ['profile', 'height: f32, kind: f32', '1.0'],
      ['shape', 'p: vec3f, width: f32', '1.0'],
      ['erosion', 'p: vec3f, height: f32, width: f32', '0.0'],
    ] as const
  ).map(([name, takes, gives]) =>
    module(`test.${name}`, {
      description: 'The same everywhere.',
      fills: `cloud.${name}`,
      code: `fn cloud_${name}(${takes}) -> f32 { return ${gives}; }\n`,
    }),
  ),
)

export const sunAt = (elevation: number, azimuth = 0, illuminance = 128000) => ({
  kind: 'directional' as const,
  id: 'sun',
  direction: [
    -Math.cos(elevation * degree) * Math.cos(azimuth * degree),
    -Math.sin(elevation * degree),
    -Math.cos(elevation * degree) * Math.sin(azimuth * degree),
  ] as Vec3,
  color: [1, 1, 1] as Vec3,
  illuminance,
})
const empty = { meshes: [], textures: [], surfaces: [], instances: [] } as const
export const skyWorld = (
  elevation: number,
  azimuth = 0,
  environment: RenderWorld['environment'] = {},
): RenderWorld => ({
  id: 'sky',
  revision: Math.round(elevation * 1e5) * 1000 + azimuth,
  ...empty,
  lights: [sunAt(elevation, azimuth)],
  environment,
})
/** A camera at a height that looks along an azimuth, up by a pitch, both in degrees, and is set to
 * an exposure value. */
export const cameraAt = (
  height: number,
  azimuth: number,
  pitch: number,
  fov = 60,
  ev100 = 15,
): Camera => {
  const eye: Vec3 = [0, height, 0]
  const flat = Math.cos(pitch * degree)
  return {
    position: eye,
    rotation: lookAt(eye, [
      flat * Math.cos(azimuth * degree),
      height + Math.sin(pitch * degree),
      flat * Math.sin(azimuth * degree),
    ]),
    fov: fov * degree,
    near: 0.1,
    aperture: 1,
    shutter: 2 ** -ev100,
    iso: 100,
  }
}
const documentOf =
  (sky: DocumentPart) =>
  (id: string, ground: number | ReturnType<typeof land>, ...parts: readonly DocumentPart[]) =>
    render.define(
      id,
      frame(),
      lightingSlots(),
      skySlots(),
      sky,
      typeof ground === 'number' ? land(ground) : ground,
      bilinearResolve(),
      toneMapping(),
      present(),
      ...parts,
    )
export const skyDocument = documentOf(skyComposite())
const last = (count: number, ...ids: readonly string[]) => ({
  frames: count,
  take: (i: number) => (i === count - 1 ? ids : []),
})

export const experiments: Readonly<Record<string, (settings: Settings) => Experiment>> = {
  /** Numbers of the atmosphere for a height of the sun and of the camera. */
  numbers: ({ sun = 45, height = 1 }) => ({
    document: skyDocument('sky.numbers', 0, atmosphere(), skyNumbers),
    modules: [sceneHost()],
    size: [64, 64],
    at: () => ({ world: skyWorld(Number(sun)), camera: cameraAt(Number(height), 0, 0) }),
    ...last(3, 'test.sky', 'test.sun', 'atmosphere.transmittance', 'atmosphere.scattering'),
  }),
  /** The clear sky as a picture. */
  clear: ({ sun = 45, height = 2, azimuth = 0, pitch = 15, fov = 70, tall = 0, ev = 15 }) => ({
    document: skyDocument('sky.clear', Number(tall), atmosphere(), imageBasedLighting()),
    modules: [sceneHost()],
    size: [960, 540],
    at: () => ({
      world: skyWorld(Number(sun)),
      camera: cameraAt(Number(height), Number(azimuth), Number(pitch), Number(fov), Number(ev)),
    }),
    ...last(3, 'scene.color', 'display.color'),
  }),
  /** Clouds as a picture, after some frames. */
  clouds: (settings) => {
    const { sun = 45, height = 2, azimuth = 0, pitch = 15, fov = 70, tall = 0, frames = 40 } = settings
    const { cover = 0.45, wind = 10, width = 960, tall_: high = 540 } = settings
    const { speed = 0, turn = 0, ev = 15 } = settings
    return {
      document: skyDocument(
        'sky.clouds',
        Number(tall),
        atmosphere(),
        cloudLayer(pick(settings, 'layer.')),
        cloudShadows(pick(settings, 'shadow.')),
        // The ground is lit by the sky and the clouds as in a real scene.
        cloudDome(),
        imageBasedLighting({ rate: 2 }),
        cloudView(pick(settings, 'view.')),
      ),
      modules: [sceneHost(), cloudHost()],
      size: [Number(width), Number(high)],
      at: (frame) => {
        const camera = cameraAt(
          Number(height),
          Number(azimuth) + (Number(turn) * frame) / 60,
          Number(pitch),
          Number(fov),
          Number(ev),
        )
        return {
          world: skyWorld(Number(sun), 0, {
            'weather.cloudCoverage': Number(cover),
            'weather.wind': [Number(wind), 0, 0],
          }),
          camera: { ...camera, position: [(Number(speed) * frame) / 60, Number(height), 0] },
        }
      },
      ...last(Number(frames), 'scene.color', 'display.color'),
    }
  },
  /** Hills in fog. */
  fog: (settings) => {
    const {
      sun = 20,
      height = 110,
      azimuth = 40,
      pitch = -8,
      fov = 50,
      tall = 80,
      frames = 4,
      ev = 13,
    } = settings
    const { width = 960, tall_: high = 540 } = settings
    return {
      document: skyDocument(
        'sky.fog',
        land(Number(tall), true),
        atmosphere(),
        terrainSlots(),
        testGround,
        groundFog(pick(settings, 'ground.')),
        mediumMarch(pick(settings, 'march.')),
      ),
      modules: [sceneHost()],
      size: [Number(width), Number(high)],
      at: () => ({
        world: skyWorld(Number(sun)),
        camera: cameraAt(Number(height), Number(azimuth), Number(pitch), Number(fov), Number(ev)),
      }),
      ...last(Number(frames), 'scene.color', 'display.color'),
    }
  },
  /** Numbers of clouds without air and sky, so that only the sun lights them. */
  cloudNumbers: ({ sun = 45, depth = 0, cover = 0.4 }) => ({
    document: skyDocument(
      'sky.cloudNumbers',
      0,
      cloudLayer(depth ? { extinction: Number(depth) / 2500 } : {}),
      ...(depth ? [fullLayer] : []),
      cloudShadows(),
      cloudNumbers,
      cloudEdges,
    ),
    modules: [sceneHost(), cloudHost()],
    size: [64, 64],
    at: () => ({
      world: skyWorld(Number(sun), 0, { 'weather.cloudCoverage': Number(cover) }),
      camera: cameraAt(2, 0, 0),
    }),
    ...last(3, 'test.march', 'test.brute', 'test.shadow', 'test.edge'),
  }),
  /** A cloud picture from every ray in every frame, or put together from few of them. */
  rebuilt: ({ stride = 3 }) => ({
    document: skyDocument(
      'sky.rebuilt',
      900,
      atmosphere(),
      cloudLayer(),
      cloudShadows(),
      cloudView({ stride: Number(stride), memory: stride === 1 ? 0.95 : 0.85 }),
    ),
    modules: [sceneHost(), cloudHost()],
    size: [480, 270],
    at: (frame) => ({
      world: skyWorld(40, 0, { 'weather.cloudCoverage': 0.4, 'weather.wind': [10, 0, 0] }),
      // It turns and then rests for a third of a second.
      camera: cameraAt(1000, 60 + Math.min(frame, 40) * 0.25, 12),
    }),
    ...last(60, 'scene.color'),
  }),
  /** An even medium in front of a level ground, for which the answer is a formula. */
  evenFog: () => ({
    document: skyDocument(
      'sky.evenFog',
      0,
      terrainSlots(),
      groundFog({ extinction: 0.02, depth: 10000, albedo: [0.5, 0.5, 0.5] }),
      mediumMarch({ forward: 0 }),
    ),
    modules: [sceneHost()],
    size: [96, 96],
    at: () => ({ world: skyWorld(90), camera: cameraAt(40, 0, -45) }),
    ...last(3, 'volume.light', 'volume.reach'),
  }),
  /** The shadows of clouds that the wind carries, on the ground and in the air. */
  drift: ({ rate = 8 }) => ({
    // This one shows the clouds of `cloudDome`.
    document: documentOf(skyBackground())(
      'sky.drift',
      200,
      atmosphere({ rate: Number(rate) }),
      cloudLayer(),
      cloudShadows({ rate: Number(rate) }),
      cloudDome({ rate: Number(rate) }),
    ),
    modules: [sceneHost(), cloudHost()],
    size: [320, 180],
    frames: 60,
    take: (frame) => (frame >= 20 ? ['scene.color'] : []),
    at: (frame) => ({
      world: skyWorld(30 - frame / 240, 0, {
        'weather.cloudCoverage': 0.4,
        'weather.wind': [40, 0, 15],
      }),
      camera: cameraAt(900, 60, -15),
    }),
  }),
}
