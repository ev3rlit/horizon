import { z } from 'zod'
import { checkTree, freeze, walkData } from '../declarations.js'
import { normalized3 } from '../direction.js'
import { id } from '../identifier.js'
import { attempt, EngineFault, issue, type Result, type SourcePath } from '../result.js'
import { multiply, type Affine } from './compile.js'
import { validateSolid } from './quality.js'
import type { XYZ } from './schema.js'
import type { Solid, SolidPart } from './solid.js'
import { add, cross, dot, minus, times } from './topology.js'

export { ringSolid } from './assembly-rings.js'

const vector = z.tuple([z.number(), z.number(), z.number()])
const pose = { id, position: vector.optional(), up: vector.optional() }
const anchor = z.strictObject({ position: vector, axis: vector })
const leaf = z.strictObject({
  ...pose,
  shape: id,
  color: z.string().regex(/^#[\da-f]{6}$/i),
  anchors: z.record(id, anchor).optional(),
})
const path = z.array(id).min(1)
const reference = z.strictObject({ part: path, anchor: id })
const attachment = z.strictObject({ from: reference, to: reference })
const clearance = z.strictObject({
  kind: z.literal('parallelCylinders'),
  left: path,
  right: path,
  minimum: z.number().nonnegative(),
})
export type AssemblyLeaf = z.infer<typeof leaf>
/** Relative paths keep every connection local when a subassembly is reused. */
export type Assembly = {
  id: string
  position?: [number, number, number]
  up?: [number, number, number]
  children: (AssemblyLeaf | Assembly)[]
  attachments?: z.infer<typeof attachment>[]
  clearances?: z.infer<typeof clearance>[]
}
export const assemblySchema: z.ZodType<Assembly> = z.strictObject({
  ...pose,
  children: z.array(z.lazy(() => z.union([leaf, assemblySchema]))).min(1),
  attachments: z.array(attachment).optional(),
  clearances: z.array(clearance).optional(),
})
type Mount = Readonly<{ position: XYZ; axis: XYZ }>
type Placed = SolidPart &
  Readonly<{
    key: readonly string[]
    shape: string
    anchors: Readonly<Record<string, Mount>>
  }>
export type Assembled = Readonly<{
  parts: readonly Placed[]
  attachments: readonly Readonly<{ from: string; to: string; distance: number; angle: number }>[]
  clearances: readonly Readonly<{ left: string; right: string; gap: number; minimum: number }>[]
}>

const origin: XYZ = [0, 0, 0]
const identity: Affine = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
function refuse(code: string, path: SourcePath, context: Record<string, number | string> = {}): never {
  throw new EngineFault(
    issue('model.' + code, { kind: 'rejection', phase: 'validation', path, context }),
  )
}
function direction(axis: XYZ, path: SourcePath): XYZ {
  return normalized3(axis) ?? refuse('axis', path)
}
function basis(node: Assembly | AssemblyLeaf, path: SourcePath): Affine {
  const y = direction(node.up ?? [0, 1, 0], [...path, 'up'])
  // Use local +Z as the heading unless it is parallel to the mounting normal.
  const x = direction(cross(y, Math.abs(y[2]) > 0.999999 ? [0, 1, 0] : [0, 0, 1]), path)
  return [...x, ...y, ...cross(x, y), ...(node.position ?? origin)]
}
function column(m: Affine, first: number): XYZ {
  return [m[first], m[first + 1], m[first + 2]]
}
function rotate(m: Affine, [x, y, z]: XYZ) {
  return add(add(times(column(m, 0), x), times(column(m, 3), y)), times(column(m, 6), z))
}

// A caller can freeze just the outer object and retain writable vertices.
// Only share complete immutable trees with the published assembly.
function snapshot(prototype: Solid) {
  let immutable = Object.isFrozen(prototype)
  walkData(prototype, {
    checked(value) {
      if (immutable && typeof value === 'object') immutable = Object.isFrozen(value)
    },
  })
  validateSolid(prototype)
  return immutable ? prototype : freeze(structuredClone(prototype))
}

// The clearance contract is the envelope swept by rotating the local bounds about +Y.
// It does not assert arbitrary triangle/triangle distance for two general meshes.
function cylinderGap(a: Placed, b: Placed, at: SourcePath) {
  const axis = column(a.matrix, 3)
  if (Math.hypot(...cross(axis, column(b.matrix, 3))) > 1e-10)
    refuse('nonParallel', at, { left: a.id, right: b.id })
  const extent = (part: Placed) => {
    let radius = 0,
      low = Infinity,
      high = -Infinity
    const offset = minus(column(part.matrix, 9), column(a.matrix, 9))
    const height = dot(offset, axis),
      scale = dot(axis, column(part.matrix, 3))
    for (const [x, y, z] of part.solid.vertices) {
      radius = Math.max(radius, Math.hypot(x, z))
      low = Math.min(low, height + y * scale)
      high = Math.max(high, height + y * scale)
    }
    return { radius, low, high, offset }
  }
  const left = extent(a),
    right = extent(b)
  const radial = Math.hypot(...cross(axis, right.offset)) - left.radius - right.radius
  const axial = Math.max(left.low - right.high, right.low - left.high)
  return radial > 0 && axial > 0 ? Math.hypot(radial, axial) : Math.max(radial, axial)
}

/** Place immutable prototypes under rigid groups, matching opposing anchors and checking
 * declared parallel cylinder envelopes. Positions and clearances use metres, angles radians. */
export function combineAssembly(
  source: Assembly,
  shapes: Readonly<Record<string, Solid>>,
): Result<Assembled> {
  return attempt(
    () => {
      checkTree(source)
      const root = assemblySchema.parse(source)
      const parts = new Map<string, Placed>()
      const checked = new Map<Solid, Solid>()
      const attachments: Assembled['attachments'][number][] = []
      const clearances: Assembled['clearances'][number][] = []
      function visit(node: Assembly | AssemblyLeaf, parent: Affine, key: string[], at: SourcePath) {
        const matrix = multiply(parent, basis(node, at))
        if (!matrix.every(Number.isFinite)) refuse('transform', at)
        if ('shape' in node) {
          const prototype: Solid | undefined = Object.getOwnPropertyDescriptor(shapes, node.shape)?.value
          if (!prototype) refuse('missingShape', [...at, 'shape'], { shape: node.shape })
          let solid = checked.get(prototype)
          if (!solid) {
            solid = snapshot(prototype)
            checked.set(prototype, solid)
          }
          const anchors = Object.fromEntries(
            Object.entries(node.anchors ?? {}).map(([name, local]) => {
              const axis = rotate(matrix, direction(local.axis, [...at, 'anchors', name, 'axis']))
              const position = add(column(matrix, 9), rotate(matrix, local.position))
              if (!position.every(Number.isFinite)) refuse('transform', [...at, 'anchors', name])
              return [name, { axis, position }]
            }),
          )
          // IDs are validated tokens and cannot contain the separator.
          const part = key.join('/')
          parts.set(part, {
            id: part,
            key,
            matrix,
            solid,
            color: node.color,
            shape: node.shape,
            anchors,
          })
          return
        }
        const names = new Set<string>()
        node.children.forEach((child, i) => {
          const path = [...at, 'children', i]
          if (names.has(child.id)) refuse('duplicateId', [...path, 'id'], { id: child.id })
          names.add(child.id)
          visit(child, matrix, [...key, child.id], path)
        })
        function find(path: string[], location: SourcePath) {
          const id = [...key, ...path].join('/')
          return parts.get(id) ?? refuse('missingPart', location, { id })
        }
        function mount(ref: z.infer<typeof reference>, location: SourcePath) {
          const part = find(ref.part, [...location, 'part'])
          if (!Object.hasOwn(part.anchors, ref.anchor))
            refuse('missingAnchor', [...location, 'anchor'], { part: part.id, anchor: ref.anchor })
          return { name: part.id + '#' + ref.anchor, ...part.anchors[ref.anchor] }
        }
        node.attachments?.forEach(({ from, to }, i) => {
          const path = [...at, 'attachments', i]
          const a = mount(from, [...path, 'from']),
            b = mount(to, [...path, 'to'])
          const distance = Math.hypot(...minus(a.position, b.position))
          if (!Number.isFinite(distance)) refuse('transform', path)
          const angle = Math.atan2(Math.hypot(...cross(a.axis, b.axis)), -dot(a.axis, b.axis))
          const result = { from: a.name, to: b.name, distance, angle }
          if (distance > 1e-5) refuse('anchorPosition', path, result)
          if (angle > 1e-6) refuse('anchorAxis', path, result)
          attachments.push(result)
        })
        node.clearances?.forEach(({ left, right, minimum }, i) => {
          const path = [...at, 'clearances', i]
          const a = find(left, [...path, 'left']),
            b = find(right, [...path, 'right'])
          const gap = cylinderGap(a, b, path)
          if (!Number.isFinite(gap)) refuse('transform', path)
          const result = { left: a.id, right: b.id, gap, minimum }
          if (gap < -1e-9) refuse('interference', path, result)
          if (gap + 1e-9 < minimum) refuse('clearance', path, result)
          clearances.push(result)
        })
      }
      visit(root, identity, [root.id], [])
      return freeze({ parts: [...parts.values()], attachments, clearances })
    },
    'validation',
    'model.assembly',
  )
}

/** Give a stable list of place names equally spaced positions on an XZ circle, in metres. */
export function radialSites(ids: readonly string[], radius: number, height = 0) {
  if (!(radius > 0 && Number.isFinite(radius)) || !Number.isFinite(height)) refuse('radius', ['radius'])
  const names = new Set<string>()
  return ids.map((name, i) => {
    if (!id.safeParse(name).success || names.has(name)) refuse('siteId', ['ids', i], { id: name })
    names.add(name)
    const angle = (2 * Math.PI * i) / ids.length
    const position: [number, number, number] = [
      radius * Math.cos(angle),
      height,
      radius * Math.sin(angle),
    ]
    return { id: name, position }
  })
}
