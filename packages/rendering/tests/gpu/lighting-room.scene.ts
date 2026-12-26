/** A room under a rectangle of light, with mirror and rough balls and an opening to the sky. */
import { lookAt, sceneHost, sphereMesh, type RenderScene, type Vec3 } from '../../src/host'
import {
  autoExposure,
  bloom,
  cascadedShadows,
  localShadows,
  probeHost,
  reflectionProbes,
  shadowHost,
  standardMaterial,
  toneMapping,
} from '../../src/features'
import { remove, render } from '../../src/index'
import { roomWorld, walls } from './lighting-room.world'
import { lit, sun, testSky } from './lighting.world'

const paint = (id: string, color: Vec3, roughness: number, metallic = 0) => ({
  ...{ id, program: 'standard', roughness, metallic },
  baseColor: [...color, 1] as const,
})
const eye: Vec3 = [-0.5, 1.9, 8.4]
const room = roomWorld(
  [
    paint('red', [0.6, 0.08, 0.05], 0.8),
    paint('green', [0.1, 0.45, 0.12], 0.8),
    paint('floor', [0.35, 0.33, 0.3], 0.25),
    paint('white', [0.75, 0.75, 0.73], 0.9),
    paint('mirror', [0.95, 0.93, 0.9], 0.02, 1),
    paint('brushed', [0.95, 0.75, 0.4], 0.35, 1),
    paint('plastic', [0.1, 0.25, 0.6], 0.3),
    {
      ...paint('lamp', [0, 0, 0], 1),
      program: 'glowing',
      emissive: [9000, 8400, 7200] as Vec3,
    },
  ],
  [
    ...walls(['red', 'green', 'floor', 'white', 'white']),
    ...['mirror', 'brushed', 'plastic'].map((surface, i) => ({
      ...{
        id: surface,
        mesh: 'ball',
        surface,
        position: [i * 2 - 2, 0.8, -0.6 + 0.5 * (i % 2)] as Vec3,
      },
      scale: 0.8,
    })),
    {
      ...{ id: 'panel', mesh: 'box', surface: 'lamp', position: [0, 3.97, 0] as Vec3 },
      ...{ scale: [2, 0.04, 1] as Vec3, castShadow: false },
    },
  ],
)
export default {
  document: render.define(
    'lighting.room',
    lit(
      'lit',
      testSky,
      reflectionProbes({ count: 2, faces: 6, size: 256, samples: 128, bounces: 4 }),
      standardMaterial('glowing', { emissive: true }),
      cascadedShadows(),
      localShadows(),
      autoExposure(),
      bloom(),
      toneMapping(),
    ),
    remove('toneMapping.simple', 'feature'),
  ),
  world: {
    ...room,
    id: 'painted room',
    meshes: [...room.meshes, sphereMesh('ball', { radius: 1, segments: 96 })],
    lights: [
      { ...sun, illuminance: 4e4 },
      {
        ...{ kind: 'rectangle', id: 'panel', position: [0, 3.94, 0], direction: [0, -1, 0] },
        ...{ right: [1, 0, 0], width: 2, height: 1, color: [1, 0.933, 0.8], candela: 18000, range: 20 },
      },
    ],
  },
  camera: {
    ...{ position: eye, rotation: lookAt(eye, [0, 1.7, 0]), fov: 0.75, near: 0.1 },
  },
  size: [1280, 720],
  modules: [sceneHost(), probeHost(), shadowHost()],
} satisfies RenderScene
