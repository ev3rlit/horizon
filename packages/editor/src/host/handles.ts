import { PerspectiveCamera, Vector3 } from 'three'
import type { Pose, Vec3 } from '../../../../src/engine/world'
import type { Section } from '../../../../src/engine/architecture'
import type { Pair } from '../model/workspace'
import type { Axis } from '../model/position'

export interface Handle {
  axis: Axis
  ux: number
  uy: number
  depth: number
  magnitude: number
  toward: number
}

export function projectHandles(pose: Pose, [width, height]: Pair, pivot: Vec3) {
  if (!width || !height) return
  const camera = new PerspectiveCamera(pose.fov, width / height)
  camera.position.set(...pose.eye)
  camera.lookAt(...pose.target)
  camera.updateMatrixWorld(true)
  const view = camera.matrixWorldInverse
  const point = new Vector3(...pivot).applyMatrix4(view)
  const depth = -point.z
  if (depth < 0.01) return
  const f = height / (2 * Math.tan((pose.fov * Math.PI) / 360))
  const px = (f * point.x) / depth,
    py = (-f * point.y) / depth
  const axes: Handle[] = []
  for (const axis of [0, 1, 2] as const) {
    const { x, y, z } = new Vector3().setComponent(axis, 1).transformDirection(view)
    // Perspective changes the projected direction as well as the scale.
    // A coaxial line has no unique screen-space inverse.
    const u = f * x + px * z,
      v = -f * y + py * z,
      magnitude = Math.hypot(u, v)
    if (magnitude < f * 0.002) continue
    axes.push({ axis, ux: u / magnitude, uy: v / magnitude, depth, magnitude, toward: z })
  }
  const pixel = (v: Vec3, by: Vec3): Pair | undefined => {
    const p = new Vector3(v[0] + by[0], v[1] + by[1], v[2] + by[2]).applyMatrix4(view)
    if (p.z >= -0.01) return
    return [width / 2 - (f * p.x) / p.z, height / 2 + (f * p.y) / p.z]
  }
  return { x: width / 2 + px, y: height / 2 + py, axes, pixel }
}

// Along a unit world axis the projected displacement is s = t*m/(D-t*c).
// Invert that equation, rejecting the vanishing point and the rear half-line.
export function axisTravel(handle: Handle, x: number, y: number) {
  const s = x * handle.ux + y * handle.uy
  const denominator = handle.magnitude + s * handle.toward
  if (!Number.isFinite(denominator) || denominator < 1e-6) return
  return (s * handle.depth) / denominator
}

// Retain large structural sections only. All three full extents come from the
// committed geometry, including the generator's rotation and repeated pieces.
export function guideBoxes(sections: readonly Section[], id: string): Vec3[][] {
  return sections
    .filter((t) => t.generator === id && t.finish === 'alloy')
    .map((item) => ({
      item,
      volume: Math.hypot(...item.x) * Math.hypot(...item.y) * Math.hypot(...item.z),
    }))
    .sort((a, b) => b.volume - a.volume)
    .slice(0, 48)
    .map(({ item }) =>
      Array.from(
        { length: 8 },
        (_, i) =>
          item.center.map(
            (n, j) =>
              n +
              (i & 1 ? 0.5 : -0.5) * item.x[j] +
              (i & 2 ? 0.5 : -0.5) * item.y[j] +
              (i & 4 ? 0.5 : -0.5) * item.z[j],
          ) as Vec3,
      ),
    )
}

export function wirePath(boxes: Vec3[][], by: Vec3, project: (v: Vec3, by: Vec3) => Pair | undefined) {
  const parts: string[] = []
  for (const box of boxes) {
    const points = box.map((v) => project(v, by))
    for (const [i, a] of points.entries()) {
      if (!a) continue
      for (const bit of [1, 2, 4]) {
        const b = points[i | bit]
        if (!(i & bit) && b)
          parts.push(
            'M' +
              a[0].toFixed(1) +
              ' ' +
              a[1].toFixed(1) +
              'L' +
              b[0].toFixed(1) +
              ' ' +
              b[1].toFixed(1),
          )
      }
    }
  }
  return parts.join('')
}
