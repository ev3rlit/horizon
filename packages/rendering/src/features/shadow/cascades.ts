import { cross, dot, normalize, scaleVector, subtract, type Matrix } from '../../scene/math'
import type { Vec3 } from '../../scene/types'

/** The geometry of cascaded shadow maps, in 64-bit numbers. All positions are in the world. */

/** Axes of a shadow map: along its u, against its v, and towards the light. */
export type LightAxes = Readonly<{ right: Vec3; up: Vec3; toward: Vec3 }>
export type CascadeSettings = Readonly<{
  /** Number of cascades. */
  count: number
  /** Distance from the camera at which the shadows end, m. */
  distance: number
  /** 0 spaces the cascades evenly, 1 by equal ratios. */
  distribution: number
  /** Distance that the first cascade covers at most, m. */
  nearest: number
  /** Width and height of a map, texels. */
  resolution: number
  /** Part of a cascade over which it fades into the next one. */
  blend: number
  /** Part of a map kept as a margin, so that it can stay where it is while the camera moves. */
  margin: number
  /** How far towards the sun an object may be and still have exact depth, m. */
  reach: number
}>
/** What one shadow map covers. Two windows of a cascade with the same axes and texel share one
 * grid of texels, whatever their centres, and that is why their edges do not swim. */
export type Window = Readonly<{
  axes: LightAxes
  /** Width of a texel, m. */
  texel: number
  /** Position of the centre along `right` and `up` in whole texels. */
  x: number
  y: number
  /** Position of the centre towards the light, m. */
  z: number
  /** Half the width of the map, m. */
  half: number
  /** Depth 0 lies this far below `z` and depth 1 this far above, m. */
  below: number
  above: number
}>
export type Sphere = Readonly<{ center: Vec3; radius: number }>

/** Returns axes for a direction towards the light. */
export function lightAxes(direction: Vec3): LightAxes {
  const toward = normalize(direction)
  const reference: Vec3 = Math.abs(toward[1]) < 0.999 ? [0, 1, 0] : [0, 0, 1]
  const right = normalize(cross(reference, toward))
  return { right, up: cross(toward, right), toward }
}

/** Returns the far distances of all cascades, nearest first, m. */
export function splitDistances(
  settings: Pick<CascadeSettings, 'count' | 'distance' | 'distribution' | 'nearest'>,
): number[] {
  // The practical split scheme of Zhang et al. 2006, started at the end of the first cascade.
  const { count, distance, distribution } = settings
  const nearest = Math.min(settings.nearest, distance)
  if (count === 1) return [distance]
  return Array.from({ length: count }, (_, i) => {
    const t = i / (count - 1)
    const even = nearest + (distance - nearest) * t
    return even + (nearest * (distance / nearest) ** t - even) * distribution
  })
}

/** Returns the smallest sphere around the part of a view between two distances along it. Its radius
 * does not depend on where the camera looks. `diagonal` is the tangent of half the angle between
 * opposite corners of the picture. */
export function sliceSphere(
  camera: Readonly<{ position: Vec3; forward: Vec3 }>,
  diagonal: number,
  near: number,
  far: number,
): Sphere {
  const k = diagonal * diagonal
  const wide = k >= (far - near) / (far + near)
  const along = wide ? far : ((far + near) / 2) * (1 + k)
  const radius = wide
    ? far * diagonal
    : Math.sqrt((far - near) ** 2 + 2 * (far * far + near * near) * k + (far + near) ** 2 * k * k) / 2
  const at = (i: number) => camera.position[i] + camera.forward[i] * along
  return { center: [at(0), at(1), at(2)], radius }
}

/** Widens a radius to one of 16 steps per doubling, so that a slow zoom rarely changes the grid of
 * texels. */
export const steppedRadius = (radius: number): number => 2 ** (Math.ceil(Math.log2(radius) * 16) / 16)

/** Returns the sphere that a cascade has to cover, including the band in which it fades. */
export const coveredSphere = (slice: Sphere, blend: number): Sphere => ({
  center: slice.center,
  radius: steppedRadius(slice.radius / (1 - blend)),
})

/** How far receivers may lie below the sphere, as in a valley, m. */
const valley = 500
/** Texels on each side of a map that stay free of the area to cover, for the filter. */
const border = 4
/** Texels between two places at which a window may stand. */
const strideOf = ({ resolution, margin }: CascadeSettings) =>
  Math.max(1, Math.floor((resolution * margin) / 2))

/** Returns the window of a cascade around a sphere. While the previous one still covers the sphere
 * it is returned as it is, and its map stays valid. */
export function fitWindow(
  sphere: Sphere,
  axes: LightAxes,
  settings: CascadeSettings,
  previous: Window | null = null,
): Window {
  const { resolution, reach } = settings
  const stride = strideOf(settings)
  // The centre may be `stride` texels away from the sphere before the window has to move.
  const texel = (2 * sphere.radius) / (resolution - 2 * (stride + border))
  const [x, y, z] = [axes.right, axes.up, axes.toward].map((axis) => dot(axis, sphere.center))
  if (
    previous &&
    previous.axes === axes &&
    previous.texel === texel &&
    Math.abs(previous.x - x / texel) <= stride &&
    Math.abs(previous.y - y / texel) <= stride &&
    Math.abs(previous.z - z) <= sphere.radius
  )
    return previous
  const snap = (v: number) => Math.round(v / texel / stride) * stride
  return {
    axes,
    texel,
    x: snap(x),
    y: snap(y),
    // Depth is measured from here, so it is a whole number of metres in 32 bits as well.
    z: Math.round(z),
    half: (resolution / 2) * texel,
    below: Math.ceil(2 * sphere.radius + valley),
    above: Math.ceil(2 * sphere.radius + reach),
  }
}

/** Centre of a window in the world, m. */
export function windowCenter({ axes, texel, x, y, z }: Window): Vec3 {
  const { right, up, toward } = axes
  const at = (i: number) => right[i] * x * texel + up[i] * y * texel + toward[i] * z
  return [at(0), at(1), at(2)]
}

/** Returns the matrix from positions relative to `origin` to the clip space of a window, whose
 * depth is reversed: 1 lies towards the light. The matrix is column major. */
export function windowMatrix(window: Window, origin: Vec3): Matrix {
  const { axes, half, below, above } = window
  const offset = subtract(origin, windowCenter(window))
  const range = below + above
  const { right, up, toward } = axes
  const column = (i: number) => [right[i] / half, up[i] / half, toward[i] / range, 0]
  return [
    ...column(0),
    ...column(1),
    ...column(2),
    dot(right, offset) / half,
    dot(up, offset) / half,
    (dot(toward, offset) + below) / range,
    1,
  ]
}

/** Whether a change of a caster can be seen in a window. A caster counts from anywhere towards the
 * light. */
export function touchesWindow(window: Window, center: Vec3, radius: number): boolean {
  if (radius === Infinity) return true
  const offset = subtract(center, windowCenter(window))
  const { axes, half, below } = window
  return (
    Math.abs(dot(axes.right, offset)) <= half + radius &&
    Math.abs(dot(axes.up, offset)) <= half + radius &&
    dot(axes.toward, offset) >= -below - radius
  )
}

/** Planes `(n, d)` around the casters of a window, for positions relative to `origin`: a caster
 * lies inside while dot(n, p) + d >= -radius. There is no plane towards the light. */
export function windowPlanes(window: Window, origin: Vec3): number[][] {
  const offset = subtract(origin, windowCenter(window))
  const { axes, half, below } = window
  const plane = (axis: Vec3, limit: number) => [...axis, dot(axis, offset) + limit]
  return [
    plane(axes.right, half),
    plane(scaleVector(axes.right, -1), half),
    plane(axes.up, half),
    plane(scaleVector(axes.up, -1), half),
    plane(axes.toward, below),
    [0, 0, 0, 1],
  ]
}
