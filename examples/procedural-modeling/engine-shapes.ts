import { ringSolid, type XYZ } from '../../packages/engine/src/modeling/index.js'
import { latheMesh, tubeMesh, type Point2 } from '../../packages/rendering/src/host/index.js'

// The renderer keeps UV and normal splits at profile edges. Label the samples
// by the generating section and sector before checking the editing solid.
export function revolve(id: string, points: readonly Point2[], segments: number) {
  const labels: [string, string][] = []
  for (let edge = 0; edge < points.length - 1; edge++)
    for (const row of [edge, edge + 1])
      for (let k = 0; k <= segments; k++)
        labels.push([String(row), String(points[row][0] === 0 ? 0 : k % segments)])
  return ringSolid(id, latheMesh(id, { points, segments }), labels)
}

export function roundPipe(id: string, points: readonly XYZ[], radius: number, segments: number) {
  const labels: [string, string][] = []
  for (let row = 0; row < points.length; row++)
    for (let k = 0; k <= segments; k++) labels.push([String(row), String(k % segments)])
  // The two end caps sample the same sectors as the end rings.
  for (const row of [0, points.length - 1])
    for (let k = 0; k < segments; k++) labels.push([String(row), String(k)])
  return ringSolid(id, tubeMesh(id, { points, radius, segments }), labels)
}

export const supportHeight = 0.16
export const motorHeight = 1.5
export const bendRadius = 0.35

/** Local prototypes, in metres. A bolt's lower face is its mounting plane. */
export function engineShapes() {
  const bend = Array.from({ length: 9 }, (_, i): XYZ => {
    const angle = (Math.PI * i) / 8
    return [-bendRadius * Math.cos(angle), 0.38 + bendRadius * Math.sin(angle), 0]
  })
  const bolt = (id: string, height: number) =>
    revolve(
      id,
      [
        [0, 0],
        [0.08, 0],
        [0.08, height - 0.015],
        [0.065, height],
        [0, height],
      ],
      6,
    )
  return {
    support: revolve(
      'support',
      [
        [0, 0],
        [1.3, 0],
        [1.3, 0.1],
        [1.2, supportHeight],
        [0, supportHeight],
      ],
      24,
    ),
    body: revolve(
      'body',
      [
        [0, 0],
        [1.05, 0],
        [1.05, 0.18],
        [0.76, 0.32],
        [0.76, 1.25],
        [1.12, 1.36],
        [1.12, motorHeight],
        [0, motorHeight],
      ],
      24,
    ),
    pipe: roundPipe('pipe', [[-bendRadius, 0, 0], ...bend, [bendRadius, 0, 0]], 0.075, 12),
    standard: bolt('standard', 0.09),
    tall: bolt('tall', 0.14),
  }
}
