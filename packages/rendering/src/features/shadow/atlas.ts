import { cross, dot, normalize, scaleVector, subtract, type Matrix } from '../../scene/math'
import type { Light, Vec3 } from '../../scene/types'

/** Places square tiles in one large texture, and the views that local lights draw into them. */

export type Tile = Readonly<{ x: number; y: number; size: number }>
/** Finds the first free place for a tile in an atlas. Sizes are powers of two and tiles lie at
 * multiples of their size, so that free space never splits into useless strips. Returns null when
 * nothing is free. */
export function placeTile(width: number, used: readonly Tile[], size: number): Tile | null {
  for (let y = 0; y + size <= width; y += size)
    for (let x = 0; x + size <= width; x += size) {
      const taken = used.some(
        (tile) =>
          tile.x < x + size && x < tile.x + tile.size && tile.y < y + size && y < tile.y + tile.size,
      )
      if (!taken) return { x, y, size }
    }
  return null
}
/** Finds places for several tiles of one size, or null when they do not all fit. */
export function placeTiles(
  width: number,
  used: readonly Tile[],
  size: number,
  count: number,
): Tile[] | null {
  const placed: Tile[] = []
  for (let i = 0; i < count; i++) {
    const tile = placeTile(width, [...used, ...placed], size)
    if (!tile) return null
    placed.push(tile)
  }
  return placed
}

export type LocalLight = Exclude<Light, { kind: 'directional' }>
/** One perspective view from a light. */
export type LightView = Readonly<{
  right: Vec3
  up: Vec3
  forward: Vec3
  /** Tangent of half the angle that the tile shows, with its border. */
  tangent: number
}>
/** Texels on each side of a tile that show more than the light needs, for the filter. */
export const tileBorder = (size: number): number => Math.max(4, size / 32)

const cube: readonly Vec3[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
]
/** Widest cone that a single tile shows, from its axis to its edge, rad. */
const widestCone = 1.2
/** Returns how many tiles a light needs: one for a narrow spot light and six for all others. */
export const viewCount = (light: LocalLight): number =>
  light.kind === 'spot' && light.outer <= widestCone ? 1 : 6
/** Returns the views of a light for tiles of a size. Six views follow the axes in the order +x, -x,
 * +y, -y, +z, -z. */
export function lightViews(light: LocalLight, size: number): LightView[] {
  const wider = size / (size - 2 * tileBorder(size))
  const single = viewCount(light) === 1 && light.kind === 'spot'
  const directions = single ? [normalize(light.direction)] : cube
  const tangent = (single ? Math.tan(light.outer) : 1) * wider
  return directions.map((forward) => {
    const reference: Vec3 = Math.abs(forward[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1]
    const right = normalize(cross(forward, reference))
    return { right, up: cross(right, forward), forward, tangent }
  })
}
/** Returns the matrix from positions relative to `origin` to the clip space of a view. Depth is
 * reversed: near / distance along the view. */
export function viewMatrix(view: LightView, light: Vec3, near: number, origin: Vec3): Matrix {
  const { right, up, forward, tangent } = view
  const offset = subtract(origin, light)
  const [x, y] = [scaleVector(right, 1 / tangent), scaleVector(up, 1 / tangent)]
  return [
    ...[0, 1, 2].flatMap((i) => [x[i], y[i], 0, forward[i]]),
    dot(x, offset),
    dot(y, offset),
    near,
    dot(forward, offset),
  ]
}
/** Planes `(n, d)` around what a view shows up to a range, for positions relative to `origin`. */
export function viewPlanes(view: LightView, light: Vec3, range: number, origin: Vec3): number[][] {
  const { right, up, forward, tangent } = view
  const offset = subtract(origin, light)
  const side = (axis: Vec3, sign: number) => {
    const inward = scaleVector(axis, sign)
    const n = normalize([0, 1, 2].map((i) => inward[i] + forward[i] * tangent) as unknown as Vec3)
    return [...n, dot(n, offset)]
  }
  return [
    side(right, 1),
    side(right, -1),
    side(up, 1),
    side(up, -1),
    [...forward, dot(forward, offset)],
    [...scaleVector(forward, -1), range - dot(forward, offset)],
  ]
}

/** Returns how many pixels of the screen a texel row of a light's tile should serve: the larger the
 * lit area looks, the more. `distance` is that of the camera from the light, m. */
export function wantedTexels(
  light: LocalLight,
  distance: number,
  pixelAngle: number,
  density: number,
): number {
  // A tile spans the lit sphere, or the disc at the end of a cone. Nobody sees more of it than fits
  // on the screen, so being inside does not count as being infinitely near.
  const width =
    2 * light.range * (viewCount(light) === 1 && light.kind === 'spot' ? Math.sin(light.outer) : 1)
  return (density * width) / (pixelAngle * Math.max(distance, light.range * 0.5))
}
