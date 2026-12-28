import { checkTree, freeze } from '../declarations.js'
import { EngineFault, attempt, issue, type SourcePath } from '../result.js'
import { modelSchema, type ModelNode, type Shape, type XYZ } from './schema.js'

/** Column-major affine matrix, with implicit last row (0,0,0,1). */
export type Affine = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
]
const identity: Affine = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
export type Instance = Readonly<{
  source: SourcePath
  shape: number
  matrix: Affine
  color: string
  reversed: boolean
}>

function invalid(code: string, path: SourcePath): never {
  throw new EngineFault(issue('model.' + code, { phase: 'compile', path }))
}
function basis([x, y, z, w]: readonly number[], [sx, sy, sz]: XYZ, p: XYZ): Affine {
  const xx = x * (2 * x),
    yy = y * (2 * y),
    zz = z * (2 * z)
  const xy = x * (2 * y),
    xz = x * (2 * z),
    yz = y * (2 * z),
    wx = w * (2 * x),
    wy = w * (2 * y),
    wz = w * (2 * z)
  return [
    (1 - (yy + zz)) * sx,
    (xy + wz) * sx,
    (xz - wy) * sx,
    (xy - wz) * sy,
    (1 - (xx + zz)) * sy,
    (yz + wx) * sy,
    (xz + wy) * sz,
    (yz - wx) * sz,
    (1 - (xx + yy)) * sz,
    ...p,
  ]
}
type Placing = Pick<Extract<ModelNode, { kind: 'transform' }>, 'position' | 'rotation' | 'scale'>
function local(node: Extract<ModelNode, { kind: 'transform' | 'between' }>, path: SourcePath): Affine {
  if (node.kind === 'between') {
    const [x, y, z] = node.from,
      [a, b, c] = node.to
    const dx = a - x,
      dy = b - y,
      dz = c - z,
      length = Math.hypot(dx, dy, dz)
    if (!length || !Number.isFinite(length)) invalid('segment', [...path, 'to'])
    // Shortest arc from +Y. For the antipodal case use a half-turn around X.
    const horizontal = Math.hypot(dx, dz)
    const half = Math.atan2(horizontal, dy) / 2
    const q = horizontal
      ? [(dz / horizontal) * Math.sin(half), 0, (-dx / horizontal) * Math.sin(half), Math.cos(half)]
      : dy < 0
        ? [1, 0, 0, 0]
        : [0, 0, 0, 1]
    return basis(q, [1, length, 1], [x + dx / 2, y + dy / 2, z + dz / 2])
  }
  return placed(node)
}
/** Convert local XYZ Euler angles in radians to the quaternion used by placements and mesh parts. */
export function rotationXYZ([x, y, z]: readonly [number, number, number]): readonly [
  number,
  number,
  number,
  number,
] {
  const a = Math.cos(x / 2),
    b = Math.cos(y / 2),
    c = Math.cos(z / 2)
  const u = Math.sin(x / 2),
    v = Math.sin(y / 2),
    w = Math.sin(z / 2)
  return [u * b * c + a * v * w, a * v * c - u * b * w, a * b * w + u * v * c, a * b * c - u * v * w]
}
export function placed(node: Placing): Affine {
  return basis(
    rotationXYZ(node.rotation ?? [0, 0, 0]),
    node.scale ?? [1, 1, 1],
    node.position ?? [0, 0, 0],
  )
}
export function multiply(a: Affine, b: Affine): Affine {
  const column = (i: number): XYZ => [
    a[0] * b[i] + a[3] * b[i + 1] + a[6] * b[i + 2],
    a[1] * b[i] + a[4] * b[i + 1] + a[7] * b[i + 2],
    a[2] * b[i] + a[5] * b[i + 1] + a[8] * b[i + 2],
  ]
  const [x, y, z] = column(9)
  return [...column(0), ...column(3), ...column(6), x + a[9], y + a[10], z + a[11]]
}
export function determinant([a, b, c, d, e, f, g, h, i]: Affine) {
  return a * (e * i - f * h) + b * (f * g - d * i) + c * (d * h - e * g)
}
export function compileModel(source: unknown) {
  checkTree(source)
  const ir = freeze(modelSchema.parse(source))
  const shapes: Shape[] = [],
    instances: Instance[] = []
  const index = new Map<string, number>()
  function visit(node: ModelNode, matrix: Affine, color: string, path: SourcePath) {
    if ('parts' in node) {
      const next = node.kind === 'model3d' ? matrix : multiply(matrix, local(node, path))
      const det = determinant(next)
      if (!det || !Number.isFinite(det) || !next.every(Number.isFinite)) invalid('transform', path)
      const tint = node.kind === 'transform' ? (node.color ?? color) : color
      node.parts.forEach((child, i) => visit(child, next, tint, [...path, 'parts', i]))
      return
    }
    if (node.kind === 'disc' && node.innerRadius >= node.radius)
      invalid('radius', [...path, 'innerRadius'])
    const key = JSON.stringify(node)
    let shape = index.get(key)
    if (shape === undefined) {
      shape = shapes.length
      shapes.push(node)
      index.set(key, shape)
    }
    instances.push({ shape, matrix, color, source: path, reversed: determinant(matrix) < 0 })
  }
  visit(ir, identity, '#ffffff', [])
  return freeze({ ir, shapes: shapes as readonly Shape[], instances: instances as readonly Instance[] })
}
export type ModelPlan = ReturnType<typeof compileModel>
/** Where to put one copy of a model, in meters and radians. */
export type Placement = Readonly<{
  id: string | number
  position: XYZ
  rotation?: XYZ
  scale?: XYZ
}>
/** Put a compiled model at each placement. Shapes are shared, and every instance names the
 * placement it belongs to, so one site with several shapes still counts once. */
export function instancesFrom(plan: ModelPlan, placements: readonly Placement[]) {
  const instances = placements.flatMap((placement, index) => {
    const base = placed(placement)
    const det = determinant(base)
    if (!det || !base.every(Number.isFinite)) invalid('transform', [index])
    return plan.instances.map((part) => {
      const matrix = multiply(base, part.matrix)
      if (!matrix.every(Number.isFinite)) invalid('transform', [index])
      return { ...part, matrix, reversed: part.reversed !== det < 0, site: placement.id }
    })
  })
  return freeze({ shapes: plan.shapes, instances })
}
export const compileModelResult = (source: unknown) =>
  attempt(() => compileModel(source), 'compile', 'model.invalid')
