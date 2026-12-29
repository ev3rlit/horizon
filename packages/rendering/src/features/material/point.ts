import { literal, node, toField, vector, within, type FieldLike, type Point } from './node'

type Three<T> = readonly [T, T, T]
const uses = ['field.points']

/** Places at which patterns are evaluated. All of them count in metres except `uv`. */
export const point = {
  /** World axes. Things that stand next to each other share one pattern. It is seamless and exact
   * at any distance from the origin. */
  world: (): Point =>
    node('point', 'point_world(input, pixel)', [], {
      uses,
      op: 'world',
      operation: { op: 'point.world@1', params: {} },
    }),
  /** Axes of the instance, so the pattern moves along. Each instance has a pattern of its own
   * unless `shared` is set. Scaling an instance does not scale the pattern. */
  object: (options: Readonly<{ shared?: boolean }> = {}): Point =>
    node('point', `point_object(input, pixel, ${String(!options.shared)})`, [], {
      uses,
      op: options.shared ? 'object' : 'instance',
      operation: { op: 'point.object@1', params: { shared: !!options.shared } },
    }),
  /** Texture coordinates of the mesh, as x and y. Sizes are then shares of the texture space. */
  uv: (): Point =>
    node('point', 'point_uv(input, pixel)', [], {
      uses,
      derives: true,
      op: 'uv',
      operation: { op: 'point.uv@1', params: {} },
    }),
  /** Multiplies each coordinate. Small factors draw a pattern out along that axis. */
  stretch(at: Point, factor: Three<number>): Point {
    factor.forEach((value) => within(value, 'factor', 1e-4, 1e4))
    return node('point', `point_stretch($0, ${vector(factor, 'factor')}, pixel)`, [at], {
      uses,
      operation: { op: 'point.stretch@1', params: { factor } },
      op: 'stretch',
      literals: [...factor],
    })
  },
  /** Moves the place by three fields in metres, which bends whatever is evaluated there. */
  warp: (at: Point, by: Three<FieldLike>): Point =>
    node('point', 'point_warp($0, $1, $2, $3, pixel)', [at, ...by.map((value) => toField(value))], {
      uses,
      operation: { op: 'point.warp@1', params: {} },
      op: 'warp',
    }),
} as const

export const size = (value: number) => literal(within(value, 'size', 1e-5, 1e5), 'size')
