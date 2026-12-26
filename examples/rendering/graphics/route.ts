/** Fixed input in metres, seconds and pixels. Consumed by the scene and the independent ray test. */
export const route = {
  version: 1,
  seed: 371,
  fps: 60,
  speed: 46,
  warm: 60,
  still: 60,
  moving: 120,
  frames: 240,
  eye: 1.6,
  near: 0.04,
  fov: Math.PI / 3,
  aperture: 11,
  shutter: 1 / 125,
  iso: 100,
  steps: 3,
  wind: [3, 0, 2],
  change: 150,
  gust: [-6, 0, 4],
} as const
export const heights = [90, 180, 720, 1080] as const
export type Height = (typeof heights)[number]
export type Api = 'webgpu' | 'webgl2'
export const modes = ['native', 'spatial', 'temporal', 'taa'] as const
export type Mode = (typeof modes)[number]
export function settings(height: Height, mode: Mode) {
  const width = (height * 16) / 9
  const temporal = mode === 'temporal' || mode === 'taa'
  const scale = mode === 'native' || mode === 'taa' ? ([1, 1] as const) : ([2, 3] as const)
  const internal = (d: number) => Math.ceil((d * scale[0]) / scale[1])
  return { width, height, temporal, scale, inner: [internal(width), internal(height)] as const }
}
export function eyeZ(seq: number) {
  return (
    (-route.speed * Math.min(route.moving, Math.max(0, seq - route.warm - route.still + 1))) / route.fps
  )
}
export function camera(seq: number) {
  const { eye, near, fov, aperture, shutter, iso } = route
  return {
    position: [0, eye, eyeZ(seq)],
    rotation: [0, 0, 0, 1],
    near,
    fov,
    aperture,
    shutter,
    iso,
  } as const
}

// Thin posts alternate sides. Two larger cuboids intersect the analytical surfaces.
export const boxes = [
  ...Array.from({ length: 17 }, (_, i) => ({
    id: 'post' + i,
    surface: 'ochre',
    position: [(i % 2 ? -1 : 1) * (0.68 + 0.21 * (i % 4)), 1.35, -4.6 - 6.25 * i] as const,
    scale: [0.18, 2.7, 0.22] as const,
  })),
  ...[7, 99].map((depth, i) => ({
    id: 'block' + i,
    surface: 'granite',
    position: [-1.28, 0.98, -depth - 0.28] as const,
    scale: [0.98, 1.96, 1.1] as const,
  })),
]
export const spheres = [7, 99].map((depth, i) => ({
  id: 'sphere' + i,
  position: [-0.56, 0.84, -depth] as const,
  radius: 0.84,
}))
