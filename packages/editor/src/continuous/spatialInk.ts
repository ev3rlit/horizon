import * as T from 'three/webgpu'
import type { SurfaceAnchor, SurfaceCamera, surfaceIndex } from './surfaces'
import type { ScreenPoint } from './workspace'

export type DrawingTool = 'pen' | 'arrow' | 'region' | 'ellipse'
export function isDrawing(kind: string): kind is DrawingTool {
  return kind === 'pen' || kind === 'arrow' || kind === 'region' || kind === 'ellipse'
}

type Index = ReturnType<typeof surfaceIndex>
type Sample = SurfaceAnchor | { readonly world: readonly number[] }
export type SpatialInk = Readonly<{
  contour: readonly ScreenPoint[]
  samples: readonly Sample[]
  freeDepth?: number
}>
export type ProjectedInk = Readonly<{
  points: readonly (ScreenPoint | null)[]
  handle: number
  path: string
  complete: boolean
  head: boolean
}>

const pixels = (a: ScreenPoint, b: ScreenPoint) => Math.hypot((a[0] - b[0]) * 1280, (a[1] - b[1]) * 720)
const mix = (a: ScreenPoint, b: ScreenPoint, t: number): ScreenPoint => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
]

// Trace the outline, including curved arrows, before picking depth. The normalized
// drag rectangle alone cannot describe a projected circle or an oblique quadrilateral.
export function contourOf(tool: DrawingTool, input: readonly ScreenPoint[]): ScreenPoint[] {
  const start = input[0],
    end = input.at(-1)!
  const right = Math.max(start[0], end[0]),
    top = Math.min(start[1], end[1])
  const w = Math.abs(start[0] - end[0]),
    h = Math.abs(start[1] - end[1])
  const points: ScreenPoint[] = []
  if (tool === 'ellipse') {
    const n = Math.min(160, Math.max(32, Math.ceil((Math.PI * Math.max(1280 * w, 720 * h)) / 9)))
    for (let i = 0; i < n; i++) {
      const angle = (2 * Math.PI * i) / n - Math.PI / 4
      points.push([right + (w * (Math.cos(angle) - 1)) / 2, top + (h * (Math.sin(angle) + 1)) / 2])
    }
    return [...points, points[0]]
  }
  if (tool === 'region') {
    const corners: ScreenPoint[] = [
      [right, top],
      [right, top + h],
      [right - w, top + h],
      [right - w, top],
    ]
    corners.forEach((a, i) => {
      const b = corners[(i + 1) % 4]
      const n = Math.max(1, Math.min(40, Math.ceil(pixels(a, b) / 9)))
      for (let j = 0; j < n; j++) points.push(mix(a, b, j / n))
    })
    return [...points, points[0]]
  }
  // Resample by arc length so pointer-event frequency does not dictate ray count.
  const lengths = [0]
  for (let i = 1; i < input.length; i++) lengths.push(lengths[i - 1] + pixels(input[i - 1], input[i]))
  const length = lengths.at(-1)!
  const steps = Math.max(1, Math.min(160, Math.ceil(length / 7)))
  points.push(start)
  for (let i = 1, j = 1; i < steps; i++) {
    const d = (length * i) / steps
    while (lengths[j] < d) j++
    points.push(mix(input[j - 1], input[j], (d - lengths[j - 1]) / (lengths[j] - lengths[j - 1])))
  }
  return [...points, end]
}

export function captureInk(
  index: Index,
  camera: SurfaceCamera,
  tool: DrawingTool,
  points: readonly ScreenPoint[],
): SpatialInk {
  const contour = contourOf(tool, points)
  const ray = new T.Raycaster(),
    uv = new T.Vector2(),
    forward = camera.getWorldDirection(new T.Vector3())
  ray.layers.mask = camera.layers.mask
  function aim([x, y]: ScreenPoint) {
    ray.setFromCamera(uv.set(2 * x - 1, 1 - 2 * y), camera)
    const cosine = ray.ray.direction.dot(forward)
    ray.near = camera.near / cosine
    ray.far = camera.far / cosine
    return cosine
  }
  const hits = contour.map((p) => {
    aim(p)
    return index.pick(ray)
  })
  // If the contour crosses open space, continue at the nearest sampled depth.
  // With no geometry at all, keep the stroke on an explicit fixed world plane.
  const fixed = hits.some(Boolean) ? undefined : camera instanceof T.PerspectiveCamera ? 5 : 20
  const closed = tool === 'region' || tool === 'ellipse'
  const samples = hits.map((hit, i): Sample => {
    if (hit) return hit
    let depth = fixed
    if (depth === undefined) {
      for (let step = 1; step < hits.length; step++) {
        const at = (k: number) => (closed ? hits[(k + hits.length - 1) % (hits.length - 1)] : hits[k])
        const near = at(i - step) ?? at(i + step)
        if (!near) continue
        depth = -new T.Vector3().fromArray(near.world).applyMatrix4(camera.matrixWorldInverse).z
        break
      }
    }
    const cosine = aim(contour[i])
    return { world: ray.ray.at(depth! / cosine, new T.Vector3()).toArray() }
  })
  return { contour, samples, freeDepth: fixed }
}

export function projectInk(index: Index, camera: SurfaceCamera, ink: SpatialInk): ProjectedInk {
  const points = ink.samples.map(
    (p) => ('id' in p ? index.project(camera, p) : index.projectWorld(camera, p.world)) ?? null,
  )
  const handle = points.findIndex(Boolean)
  let path = '',
    complete = true,
    head = false
  for (let i = 0; i < points.length; i++) {
    head = false
    const p = points[i]
    if (!p) {
      complete = false
      continue
    }
    const last = points[i - 1]
    // A close-up can magnify a continuous stroke by much more than 4x.
    // Only break long jumps where adjacent samples can move independently.
    const previous = ink.samples[i - 1],
      current = ink.samples[i]
    const discontinuity =
      last &&
      ink.freeDepth === undefined &&
      !('id' in previous && 'id' in current && previous.id === current.id) &&
      pixels(last, p) > Math.max(36, 4 * pixels(ink.contour[i - 1], ink.contour[i]))
    if (discontinuity) complete = false
    head = !!last && !discontinuity
    path += (head ? 'L' : 'M') + (p[0] * 1280).toFixed(2) + ' ' + (p[1] * 720).toFixed(2)
  }
  return { points, handle, path, complete, head }
}

/** Cache only for the lifetime of one rendered camera/scene pair. */
export function surfaceProjection(index: Index, camera: SurfaceCamera) {
  const positions = new WeakMap<SurfaceAnchor, ScreenPoint | undefined>()
  const drawings = new WeakMap<SpatialInk, ProjectedInk>()
  return {
    position(anchor: SurfaceAnchor) {
      if (!positions.has(anchor)) positions.set(anchor, index.project(camera, anchor))
      return positions.get(anchor)
    },
    capture: (tool: DrawingTool, points: readonly ScreenPoint[]) =>
      captureInk(index, camera, tool, points),
    drawing(ink: SpatialInk) {
      const cached = drawings.get(ink)
      if (cached) return cached
      const next = projectInk(index, camera, ink)
      drawings.set(ink, next)
      return next
    },
  }
}
