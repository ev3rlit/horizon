import { cellSize, type viewFields } from '../shader/view'
import { multiply, normalize, rotate, splitPosition, subtract, transform, type Matrix } from './math'
import type { ViewCamera as Camera, Vec3 } from './types'

/** Sunny 16 at ISO 100. A camera without exposure settings uses these. */
export const defaultExposure = { aperture: 16, shutter: 1 / 125, iso: 100 } as const

/** Returns the exposure value at ISO 100: `log2(N^2 / t * 100 / S)`. */
export function exposureValue(camera: Pick<Camera, 'aperture' | 'shutter' | 'iso'>): number {
  const { aperture, shutter, iso } = { ...defaultExposure, ...defined(camera) }
  return Math.log2(((aperture * aperture) / shutter) * (100 / iso))
}
/** Returns the factor from luminance in cd/m^2 to a display value of 1, for the luminance that
 * saturates the sensor: `1 / (1.2 * 2^EV100)`, as Frostbite and Filament define it. */
export const exposureOf = (camera: Pick<Camera, 'aperture' | 'shutter' | 'iso'>): number =>
  1 / (1.2 * 2 ** exposureValue(camera))
const defined = <T extends object>(value: T) =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T

/** Returns element `index` of the van der Corput sequence in a base; `index` starts at 1. */
export function halton(index: number, base: number): number {
  let result = 0
  let fraction = 1
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    fraction /= base
    result += fraction * (i % base)
  }
  return result
}
/** Returns how many jitter offsets are needed before output pixels are covered evenly, as in
 * FSR2: 8 at the same size and 8 * ratio^2 when upscaling. */
export const jitterPhases = (render: number, output: number): number =>
  Math.max(8, Math.floor(8 * (output / render) ** 2))
/** Returns the jitter of a frame in rendered pixels, each axis within half a pixel. */
export function jitterOffset(frame: number, phases: number): readonly [number, number] {
  const index = (frame % phases) + 1
  return [halton(index, 2) - 0.5, halton(index, 3) - 0.5]
}

/** Returns a reversed projection with an infinite far plane: depth is 1 at `near` and 0 at
 * infinity. `jitter` is an offset in UV, whose y points down. */
export function projectionMatrix(
  fov: number,
  aspect: number,
  near: number,
  jitter: readonly [number, number] = [0, 0],
): number[] {
  const f = 1 / Math.tan(fov / 2)
  // The z column times -z divides out to a constant clip offset.
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, -2 * jitter[0], 2 * jitter[1], 0, -1, 0, 0, near, 0]
}
/** Build the finite orthographic transform with the same clip conventions as the infinite perspective camera. */
export function orthographicMatrix(
  height: number,
  aspect: number,
  near: number,
  far: number,
  jitter: readonly [number, number] = [0, 0],
): number[] {
  return [
    2 / (height * aspect),
    0,
    0,
    0,
    0,
    2 / height,
    0,
    0,
    0,
    0,
    1 / (far - near),
    0,
    2 * jitter[0],
    -2 * jitter[1],
    far / (far - near),
    1,
  ]
}
/** Return the vertical metres per pixel at one metre (all distances for orthographic views). */
export function pixelHeight(camera: Camera, rows: number): number {
  return (camera.projection === 'orthographic' ? camera.height : 2 * Math.tan(camera.fov / 2)) / rows
}
/** Return inverse projection without inverting the rigid view transform. */
const inverseProjection = (p: Matrix): number[] =>
  p[15] === 1
    ? [
        1 / p[0],
        0,
        0,
        0,
        0,
        1 / p[5],
        0,
        0,
        0,
        0,
        1 / p[10],
        0,
        -p[12] / p[0],
        -p[13] / p[5],
        -p[14] / p[10],
        1,
      ]
    : [1 / p[0], 0, 0, 0, 0, 1 / p[5], 0, 0, 0, 0, 0, 1 / p[14], p[8] / p[0], p[9] / p[5], -1, 0]

/** Six planes `(n, d)` with `dot(n, p) + d >= 0` inside, in camera relative space. Order:
 * left, right, bottom, top, near and far. Infinite perspective views have a neutral far plane. */
export function frustumPlanes(viewProjection: Matrix): readonly (readonly number[])[] {
  const row = (r: number) => [0, 1, 2, 3].map((c) => viewProjection[c * 4 + r])
  const [x, y, z, w] = [row(0), row(1), row(2), row(3)]
  const plane = (a: readonly number[], b: readonly number[], sign: number) => {
    const p = a.map((v, i) => v + sign * b[i])
    const length = Math.hypot(p[0], p[1], p[2])
    return p.map((v) => v / length)
  }
  return [
    plane(w, x, 1),
    plane(w, x, -1),
    plane(w, y, 1),
    plane(w, y, -1),
    plane(w, z, -1),
    viewProjection[15] === 1 ? plane(z, z, 1) : [0, 0, 0, 1],
  ]
}
/** Returns whether a sphere may touch the inside of all planes. */
export const sphereInFrustum = (
  planes: readonly (readonly number[])[],
  center: Vec3,
  radius: number,
): boolean =>
  planes.every((p) => p[0] * center[0] + p[1] * center[1] + p[2] * center[2] + p[3] >= -radius)

/** What the next frame needs to know about this one. */
export type CameraFrame = Readonly<{
  position: Vec3
  orthographic?: boolean
  stableViewProjection: Matrix
  jitter: readonly [number, number]
}>
export type ViewValues = Readonly<Record<(typeof viewFields)[number][0], number | readonly number[]>>

function matrices(camera: Camera, aspect: number, jitter: readonly [number, number]) {
  const axes = (
    [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ] as const
  ).map((axis) => rotate(camera.rotation, axis))
  // The camera is the origin, so the view matrix is the transposed rotation alone.
  const view = [...[0, 1, 2].flatMap((i) => [axes[0][i], axes[1][i], axes[2][i], 0]), ...[0, 0, 0, 1]]
  const rotation = [...axes[0], 0, ...axes[1], 0, ...axes[2], 0, 0, 0, 0, 1]
  const projection =
    camera.projection === 'orthographic'
      ? orthographicMatrix(camera.height, aspect, camera.near, camera.far, jitter)
      : projectionMatrix(camera.fov, aspect, camera.near, jitter)
  return { view, rotation, projection, viewProjection: multiply(projection, view) }
}

/** Computes every field of the `view` block for one frame. World positions are relative to the
 * camera, so all large numbers cancel here in doubles and never reach a shader. */
export function cameraValues(
  camera: Camera,
  frame: Readonly<{
    render: readonly [number, number]
    output: readonly [number, number]
    frame: number
    time: number
    delta: number
    jitter: boolean
    /** Null on the first frame and after a cut. */
    previous: CameraFrame | null
    seed?: number
  }>,
): Readonly<{ values: ViewValues; planes: readonly (readonly number[])[]; next: CameraFrame }> {
  const { render, output } = frame
  const orthographic = camera.projection === 'orthographic'
  const previous = !!frame.previous?.orthographic === orthographic ? frame.previous : null
  const { cell, local } = splitPosition(camera.position)
  const offset = frame.jitter
    ? jitterOffset(frame.frame, jitterPhases(render[1], output[1]))
    : ([0, 0] as const)
  const jitter = [offset[0] / render[0], offset[1] / render[1]] as const
  // Of the output: whole rendered pixels hit the ratio only roughly, and the picture must not
  // stretch a little whenever the render size changes.
  const aspect = output[0] / output[1]
  const { view, rotation, projection, viewProjection } = matrices(camera, aspect, jitter)
  const stable = matrices(camera, aspect, [0, 0]).viewProjection
  const moved = previous ? subtract(camera.position, previous.position) : ([0, 0, 0] as const)
  const shift = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...moved, 1]
  return {
    planes: frustumPlanes(stable),
    next: { position: camera.position, orthographic, stableViewProjection: stable, jitter },
    values: {
      viewProjection,
      inverseViewProjection: multiply(rotation, inverseProjection(projection)),
      stableViewProjection: stable,
      previousViewProjection: previous ? multiply(previous.stableViewProjection, shift) : stable,
      view,
      projection,
      cell,
      frame: frame.frame,
      origin: local,
      time: frame.time % 3600,
      forward: normalize(rotate(camera.rotation, [0, 0, -1])),
      delta: frame.delta,
      previousOffset: moved,
      near: camera.near,
      renderSize: render,
      outputSize: output,
      jitter,
      previousJitter: previous ? previous.jitter : jitter,
      exposure: exposureOf(camera),
      pixelAngle: pixelHeight(camera, render[1]),
      historyValid: previous ? 1 : 0,
      seed: frame.seed ?? hashFrame(frame.frame),
    },
  }
}
/** Spreads consecutive frame numbers over 32 bits (Wang hash). */
export function hashFrame(frame: number): number {
  let h = (frame ^ 61 ^ (frame >>> 16)) >>> 0
  h = Math.imul(h, 9)
  h = (h ^ (h >>> 4)) >>> 0
  h = Math.imul(h, 0x27d4eb2d)
  return (h ^ (h >>> 15)) >>> 0
}
/** Projects a world position to UV and depth with the matrices of `cameraValues`. */
export function projectPoint(
  values: ViewValues,
  position: Vec3,
  matrix: 'viewProjection' | 'stableViewProjection' | 'previousViewProjection' = 'viewProjection',
): Readonly<{ uv: readonly [number, number]; depth: number; w: number }> {
  const cell = values.cell as Vec3
  const origin = values.origin as Vec3
  const relative = position.map((v, i) => v - cell[i] * cellSize - origin[i]) as unknown as Vec3
  const [x, y, z, w] = transform(values[matrix] as Matrix, [...relative, 1])
  return { uv: [(x / w) * 0.5 + 0.5, 0.5 - (y / w) * 0.5], depth: z / w, w }
}
/** Returns the frustum planes of a camera in camera relative space, without jitter. */
export function cameraPlanes(camera: Camera, aspect: number): readonly (readonly number[])[] {
  return frustumPlanes(matrices(camera, aspect, [0, 0]).viewProjection)
}
