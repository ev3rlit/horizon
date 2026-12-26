import {
  boxMesh,
  lookAt,
  planeMesh,
  sphereMesh,
  type Camera,
  type RenderWorld,
  type Vec3,
} from '../../src/host'

/** Evenly spread numbers in [0, 1) that are the same every time. */
const spread = (i: number, step: number) => (0.5 + i * step) % 1
const tone = (i: number): Vec3 => {
  const angle = 2 * Math.PI * spread(i, 0.618034)
  return [0, 2.1, 4.2].map((shift) => 0.55 + 0.45 * Math.cos(angle + shift)) as unknown as Vec3
}
/** A plain with columns at night, under lamps of all kinds. */
export const lampWorld = (count = 300): RenderWorld => ({
  id: 'lamps',
  revision: 1,
  meshes: [
    boxMesh('box', 1),
    sphereMesh('ball', { radius: 1, segments: 64 }),
    planeMesh('ground', { width: 300, depth: 300 }),
  ],
  textures: [],
  surfaces: [
    { id: 'ground', program: 'standard', baseColor: [0.3, 0.3, 0.32, 1], roughness: 0.35, metallic: 0 },
    { id: 'stone', program: 'standard', baseColor: [0.5, 0.48, 0.45, 1], roughness: 0.6, metallic: 0 },
    { id: 'metal', program: 'standard', baseColor: [0.9, 0.88, 0.85, 1], roughness: 0.25, metallic: 1 },
  ],
  instances: [
    { id: 'ground', mesh: 'ground', surface: 'ground', position: [0, 0, 0] },
    ...Array.from({ length: 60 }, (_, i) => ({
      id: `thing ${i}`,
      mesh: i % 3 ? 'box' : 'ball',
      surface: i % 3 ? 'stone' : 'metal',
      position: [
        60 * (spread(i, 0.7548777) - 0.5),
        i % 3 ? 1.5 : 1,
        20 - 70 * spread(i, 0.56984),
      ] as Vec3,
      scale: (i % 3 ? [0.8, 3, 0.8] : 1) as Vec3 | number,
    })),
  ],
  lights: Array.from({ length: count }, (_, i) => {
    const position: Vec3 = [
      70 * (spread(i, 0.7548777) - 0.5),
      0.6 + 2.4 * spread(i, 0.3819),
      16 - 70 * spread(i, 0.5698403),
    ]
    const common = { id: `lamp ${i}`, position, color: tone(i), range: 4 + 5 * spread(i, 0.4142) }
    const down: Vec3 = [spread(i, 0.21) - 0.5, -1, spread(i, 0.87) - 0.5]
    switch (i % 4) {
      case 0:
        return { ...common, kind: 'point' as const, candela: 60 }
      case 1:
        return { ...common, kind: 'point' as const, candela: 60, radius: 0.15 }
      case 2:
        return {
          ...common,
          kind: 'spot' as const,
          direction: down,
          candela: 200,
          inner: 0.3,
          outer: 0.6,
        }
      default:
        return {
          ...common,
          kind: 'rectangle' as const,
          direction: down,
          right: [1, 0, 0.2] as Vec3,
          width: 1.4,
          height: 0.3,
          candela: 100,
        }
    }
  }),
  environment: {},
})
const eye: Vec3 = [0, 5, 22]
/** Exposed for a street at night. */
export const lampCamera: Camera = {
  position: eye,
  rotation: lookAt(eye, [0, 0.5, 2]),
  fov: 0.9,
  near: 0.1,
  aperture: 2,
  shutter: 1 / 15,
  iso: 800,
}
