import type { Vec3 } from '../scene/types'
import { cellCenter } from './cache-demand'
import { fail } from '../ir/fault'

export type WorldBox = Readonly<{ minimum: Vec3; maximum: Vec3 }>
export type LightEdit = Readonly<
  {
    /** Omit when no bounded set of directly affected cells can be proven. */
    cells?: readonly string[]
  } & (
    | { kind: 'view' | 'light' | 'coverage' | 'material' | 'unknown' }
    | { kind: 'emission'; reusable: boolean }
    | { kind: 'geometry'; mesh?: string }
    | { kind: 'structure'; role: string }
  )
>

/** Finds cells touching a swept world-space region or its separately bounded light-space occlusion. */
export function intersecting(
  cells: readonly string[],
  spacingM: number,
  bounds: Readonly<{ before?: WorldBox; after?: WorldBox; shadow?: WorldBox; paddingM?: number }>,
) {
  const { before, after, shadow, paddingM = 0 } = bounds
  if (!Number.isFinite(paddingM) || paddingM < 0)
    fail('lighting.bounds', ['lighting', 'paddingM'], 'Invalid interpolation radius.')
  const boxes = [before, after, shadow].filter((b): b is WorldBox => b !== undefined)
  for (const box of boxes)
    for (let i = 0; i < 3; i++) {
      if (
        !Number.isFinite(box.minimum[i]) ||
        !Number.isFinite(box.maximum[i]) ||
        box.minimum[i] > box.maximum[i]
      )
        fail('lighting.bounds', ['lighting', 'bounds', i], 'Invalid world-space interval.')
    }
  // Include the entire swept interval even when the two endpoint boxes do not touch.
  const path = [before, after].filter((b): b is WorldBox => b !== undefined)
  if (!path.length) return cells
  const regions = [
    {
      low: [0, 1, 2].map((i) => Math.min(...path.map((b) => b.minimum[i]))),
      high: [0, 1, 2].map((i) => Math.max(...path.map((b) => b.maximum[i]))),
    },
  ]
  if (shadow) regions.push({ low: [...shadow.minimum], high: [...shadow.maximum] })
  return cells.filter((key) => {
    const p = cellCenter(key, spacingM)
    const margin = paddingM + spacingM * 2 ** Number(key.split(':')[0]) * 0.5
    return regions.some((box) =>
      p.every((v, k) => v >= box.low[k] - margin && v <= box.high[k] + margin),
    )
  })
}

/** Composes edits over a snapshot of reverse radiance dependencies. Geometry-only distances
 * have no bounce dependencies. The reflection set is the union for packed storage. */
export function impact(
  cells: readonly string[],
  edits: readonly LightEdit[],
  readers: Readonly<Record<string, readonly string[]>> = {},
) {
  const distance = new Set<string>(),
    light = new Set<string>(),
    response = new Set<string>()
  const geometry = new Set<string>(),
    pipelines = new Set<string>()
  for (const edit of edits) {
    if (edit.kind === 'view' || (edit.kind === 'emission' && edit.reusable)) continue
    if (edit.kind === 'geometry' && edit.mesh) geometry.add(edit.mesh)
    if (edit.kind === 'structure') pipelines.add(edit.role)
    const scope = edit.kind === 'unknown' ? cells : (edit.cells ?? cells)
    for (const cell of scope) {
      if (edit.kind === 'geometry' || edit.kind === 'coverage' || edit.kind === 'unknown')
        distance.add(cell)
      if (edit.kind !== 'emission') light.add(cell)
      if (edit.kind !== 'light') response.add(cell)
    }
  }
  // Set iteration includes newly reached neighbours and visits every vertex at most once.
  for (const layer of [light, response])
    for (const cell of layer) {
      if (Object.hasOwn(readers, cell)) for (const reader of readers[cell]) layer.add(reader)
    }
  const visible = [...new Set(cells)]
  return {
    distance: visible.filter((cell) => distance.has(cell)),
    light: visible.filter((cell) => light.has(cell)),
    response: visible.filter((cell) => response.has(cell)),
    reflection: visible.filter((cell) => light.has(cell) || response.has(cell)),
    geometry: [...geometry],
    pipelines: [...pipelines],
  }
}
