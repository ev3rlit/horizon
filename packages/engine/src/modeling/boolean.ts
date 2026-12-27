import { freeze } from '../declarations.js'
import { EngineFault, issue } from '../result.js'
import type { XYZ } from './schema.js'
import type { ElementKey, Solid, SolidFace } from './solid.js'
import { validateSolid } from './quality.js'

export type BoxOperand = Readonly<{ center: XYZ; size: XYZ }>
export type BoxOperation = 'union' | 'intersection' | 'difference'

const axes = [0, 1, 2] as const
function bounds(box: BoxOperand, name: string) {
  return axes.map((axis) => {
    const half = box.size[axis] / 2
    const lo = box.center[axis] - half,
      hi = box.center[axis] + half
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || !(lo < hi)) {
      throw new EngineFault(issue('model.boxBounds', { path: [name, 'size', axis] }))
    }
    return [lo, hi] as const
  })
}

/** Combine two axis-aligned boxes in one metre space. Empty and non-manifold results are rejected. */
export function boxBoolean(id: string, operation: BoxOperation, a: BoxOperand, b: BoxOperand): Solid {
  const operands = [bounds(a, 'a'), bounds(b, 'b')]
  // The input planes partition space exactly. Every open cell lies wholly inside or outside
  // each operand, including when faces coincide. Use the same splits on every boundary.
  const planes = axes.map((axis) => {
    const cuts = new Map<number, ElementKey[]>()
    operands.forEach((box, input) => {
      box[axis].forEach((position, side) => {
        const source = [id, input ? 'b' : 'a', 'face', (side ? '+' : '-') + 'XYZ'[axis]]
        cuts.set(position, [...(cuts.get(position) ?? []), source])
      })
    })
    return [...cuts].sort(([x], [y]) => x - y).map(([at, sources]) => ({ at, sources }))
  })
  function occupied(cell: number[]) {
    if (cell.some((at, k) => at < 0 || at + 1 >= planes[k].length)) return false
    const [left, right] = operands.map((box) =>
      cell.every((at, k) => planes[k][at].at >= box[k][0] && planes[k][at + 1].at <= box[k][1]),
    )
    switch (operation) {
      case 'union':
        return left || right
      case 'intersection':
        return left && right
      case 'difference':
        return left && !right
      default:
        throw new EngineFault(issue('model.booleanOperation', { path: ['operation'] }))
    }
  }
  const vertices: XYZ[] = [],
    vertexKeys: ElementKey[] = [],
    faces: SolidFace[] = []
  const known = new Map<string, number>()
  function vertex(point: number[]) {
    const key = point.join(',')
    let i = known.get(key)
    if (i === undefined) {
      const [x, y, z] = point.map((index, k) => planes[k][index].at)
      i = vertices.push([x, y, z]) - 1
      vertexKeys.push([id, 'vertex', ...point.map((index, k) => planes[k][index].sources)])
      known.set(key, i)
    }
    return i
  }
  function boundary(cell: number[], axis: number, sign: number) {
    const adjacent = [...cell]
    adjacent[axis] += sign
    if (occupied(adjacent)) return
    const plane = planes[axis][cell[axis] + (sign > 0 ? 1 : 0)]
    const u = (axis + 1) % 3,
      v = (axis + 2) % 3
    const parents = plane.sources.filter(([, name]) => {
      const box = operands[name === 'a' ? 0 : 1]
      return [u, v].every(
        (k) => planes[k][cell[k]].at >= box[k][0] && planes[k][cell[k] + 1].at <= box[k][1],
      )
    })
    function corner(x: number, y: number) {
      const point = [...cell]
      if (sign > 0) point[axis]++
      point[u] += x
      point[v] += y
      return vertex(point)
    }
    const loop = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)]
    if (sign < 0) loop.reverse()
    // Planar projection in metres remains continuous across a subdivision on the same face.
    faces.push({
      key: [id, operation, 'face', parents, loop.map((i) => vertexKeys[i])],
      parents,
      vertices: loop,
      uv: loop.map((i) => [sign * vertices[i][u], vertices[i][v]]),
    })
  }
  for (let x = 0; x < planes[0].length - 1; x++)
    for (let y = 0; y < planes[1].length - 1; y++)
      for (let z = 0; z < planes[2].length - 1; z++) {
        const cell = [x, y, z]
        if (!occupied(cell)) continue
        for (const axis of axes) {
          boundary(cell, axis, -1)
          boundary(cell, axis, 1)
        }
      }
  if (!faces.length) throw new EngineFault(issue('model.emptySolid', { context: { id, operation } }))
  const solid = { vertices, vertexKeys, faces }
  validateSolid(solid)
  return freeze(solid)
}
