import {
  bevelBox,
  boxSolid,
  type SculptBrush,
  type XYZ,
} from '../../../packages/engine/src/modeling/index.js'
import { revolve, roundPipe } from '../engine-shapes.js'

export type V = XYZ
type Profile = readonly (readonly [number, number])[]
type Shape =
  | { kind: 'box'; size: V; bevel: number }
  | { kind: 'lathe'; profile: Profile; segments: number }
  | { kind: 'pipe'; path: readonly V[]; radius: number; segments: number }

/** Plain authoring data. Shape coordinates stay local and placements use XYZ radians. */
export type Piece = Readonly<{
  id: string
  shape: Shape
  color: string
  position: V
  rotation?: V
  scale?: V
  sculpt?: Pick<SculptBrush, 'center' | 'radius' | 'delta'>
}>

export function box(id: string, size: V, color: string, position: V, bevel = 0, rotation?: V): Piece {
  return { id, shape: { kind: 'box', size, bevel }, color, position, rotation }
}

export function lathe(
  id: string,
  profile: Profile,
  color: string,
  position: V,
  rotation?: V,
  segments = 32,
  scale?: V,
): Piece {
  return { id, shape: { kind: 'lathe', profile, segments }, color, position, rotation, scale }
}

// Poles are exact, avoiding a zero-area seam at sin(pi).
const ball = Array.from(
  { length: 13 },
  (_, i) =>
    [i === 0 || i === 12 ? 0 : Math.sin((i * Math.PI) / 12), -Math.cos((i * Math.PI) / 12)] as const,
)
const smallBall = ball.filter((_, i) => i % 2 === 0)

export function orb(id: string, radii: V, color: string, position: V, rotation?: V): Piece {
  return lathe(id, ball, color, position, rotation, 20, radii)
}

/** Half as many rings and sectors for small decorations. Both poles remain exact. */
export function bead(id: string, radii: V, color: string, position: V, rotation?: V): Piece {
  return lathe(id, smallBall, color, position, rotation, 10, radii)
}

export function rod(id: string, from: V, to: V, radius: number, color: string, segments = 16): Piece {
  const [x, y, z] = to.map((v, i) => v - from[i])
  const length = Math.hypot(x, y, z)
  if (!(length > 0 && radius > 0)) throw RangeError(id + ' needs a positive length and radius')
  const rotation: V = [Math.atan2(z, y), 0, Math.atan2(-x, Math.hypot(y, z))]
  return lathe(
    id,
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    color,
    from,
    rotation,
    segments,
    [radius, length, radius],
  )
}

export function pipe(
  id: string,
  points: readonly V[],
  radius: number,
  color: string,
  segments = 12,
): Piece {
  if (points.length < 2) throw RangeError(id + ' needs two endpoints')
  const position = points[0]
  const path = points.map(([x, y, z]): V => [x - position[0], y - position[1], z - position[2]])
  return { id, shape: { kind: 'pipe', path, radius, segments }, color, position }
}

export function solid(id: string, shape: Shape) {
  switch (shape.kind) {
    case 'box': {
      const raw = boxSolid(id, shape.size)
      return shape.bevel ? bevelBox(raw, id + 'Edge', shape.bevel) : raw
    }
    case 'lathe':
      return revolve(id, shape.profile, shape.segments)
    case 'pipe':
      return roundPipe(id, shape.path, shape.radius, shape.segments)
  }
}
