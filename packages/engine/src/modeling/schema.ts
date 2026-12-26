import { z } from 'zod'
import { compose, type Part } from '../composition/dsl.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import { checkTree } from '../declarations.js'
import type { Triple } from '../direction.js'

const xyz = z.tuple([z.number(), z.number(), z.number()])
const positive = z.number().positive()
const sides = z.int().min(3).max(1024)
const subdivision = z.int().min(0).max(32)
const pigment = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .describe('sRGB #RRGGBB')
export const shapeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('box'), size: z.tuple([positive, positive, positive]) }),
  z.strictObject({ kind: z.literal('sphere'), radius: positive, detail: subdivision }),
  z.strictObject({
    kind: z.literal('polyhedron'),
    solid: z.enum(['octahedron', 'dodecahedron', 'icosahedron']),
    radius: positive,
  }),
  z.strictObject({
    kind: z.literal('cylinder'),
    radius: positive,
    topRadius: z.number().nonnegative(),
    height: positive,
    segments: sides,
  }),
  z.strictObject({ kind: z.literal('plane'), width: positive, height: positive }),
  z.strictObject({
    kind: z.literal('disc'),
    radius: positive,
    innerRadius: z.number().nonnegative(),
    segments: sides,
  }),
])
export type Shape = z.infer<typeof shapeSchema>
/** Values along the X, Y and Z axes. */
export type XYZ = Triple
type Placement = {
  position?: XYZ
  rotation?: XYZ
  scale?: XYZ
  color?: string
}
export type ModelNode =
  | Shape
  | (Placement & { kind: 'transform'; parts: readonly ModelNode[] })
  | { kind: 'between'; from: XYZ; to: XYZ; parts: readonly ModelNode[] }
  | Model
export type Model = { kind: 'model3d'; version: 1; unit: 'm'; angle: 'rad'; parts: readonly ModelNode[] }
/** A shape, a transform, or a list of them. */
export type ModelPart = Part<ModelNode>

const children = z.array(z.lazy((): z.ZodType<ModelNode> => nodeSchema)).min(1)
const root = z.strictObject({
  kind: z.literal('model3d'),
  version: z.literal(1),
  unit: z.literal('m'),
  angle: z.literal('rad'),
  parts: children,
})
export const modelSchema: z.ZodType<Model> = root
const factor = z.union([z.number().negative(), positive])
const nodeSchema: z.ZodType<ModelNode> = z.discriminatedUnion('kind', [
  ...shapeSchema.options,
  root,
  z.strictObject({
    kind: z.literal('transform'),
    parts: children,
    position: xyz.optional(),
    rotation: xyz.optional(),
    scale: z.tuple([factor, factor, factor]).optional(),
    color: pigment.optional(),
  }),
  z.strictObject({ kind: z.literal('between'), from: xyz, to: xyz, parts: children }),
])

/** Combine shapes and transforms into one model, in metres and radians. */
export function model(...parts: ModelPart[]): Model {
  const data = { kind: 'model3d', version: 1, unit: 'm', angle: 'rad', parts: compose(...parts) }
  checkTree(data)
  return modelSchema.parse(data)
}
export const modelResult = (...parts: ResultPart<ModelNode>[]) =>
  withParts<ModelNode, Model>(parts, (items) => model(items))
/** Move, turn, scale and color the parts together. */
export const transform = (placement: Placement, ...parts: ModelPart[]): ModelNode => ({
  ...placement,
  kind: 'transform',
  parts: compose(...parts),
})
/** Move the parts by metres along each axis. */
export const translate = (x: number, y: number, z: number, ...parts: ModelPart[]) =>
  transform({ position: [x, y, z] }, ...parts)
/** Turn the parts by radians around each axis. */
export const rotate = (x: number, y: number, z: number, ...parts: ModelPart[]) =>
  transform({ rotation: [x, y, z] }, ...parts)
/** Stretch the parts along each axis. */
export const scale = (x: number, y: number, z: number, ...parts: ModelPart[]) =>
  transform({ scale: [x, y, z] }, ...parts)
/** Color the parts, such as `paint('#ffaf57', sphere())`. */
export const paint = (color: string, ...parts: ModelPart[]) => transform({ color }, ...parts)
/** Keep the parts and add their mirror image across the YZ plane. */
export const mirrorX = (...parts: ModelPart[]) => compose(scale(-1, 1, 1, ...parts), ...parts)
/** Stretch the parts from one point to another, for a beam or a limb. */
export const between = (from: XYZ, to: XYZ, ...parts: ModelPart[]): ModelNode => ({
  kind: 'between',
  from,
  to,
  parts: compose(...parts),
})
/** A box centered on the origin, given its full size on each axis. */
export const box = (size: XYZ = [1, 1, 1]): Shape => ({ kind: 'box', size: [...size] })
/** A sphere centered on the origin. Each icosahedron edge is split into
 * `detail + 1` parts, so a higher detail is rounder and costs more. */
export const sphere = ({ radius = 1, detail = 2 } = {}): Shape => ({ kind: 'sphere', radius, detail })
/** A regular solid with flat faces. */
export const polyhedron = (
  solid: Extract<Shape, { kind: 'polyhedron' }>['solid'],
  radius = 1,
): Shape => ({ kind: 'polyhedron', solid, radius })
/** A cylinder along the Y axis, centered on the origin. A different topRadius makes it
 * taper. */
export const cylinder = ({
  radius = 1,
  topRadius = radius,
  height = 1,
  segments = 16,
}: { radius?: number; topRadius?: number; height?: number; segments?: number } = {}): Shape => ({
  kind: 'cylinder',
  radius,
  topRadius,
  height,
  segments,
})
/** A cone along the Y axis, centered on the origin. */
export const cone = ({ radius = 1, height = 1, segments = 16 } = {}) =>
  cylinder({ radius, height, segments, topRadius: 0 })
/** A flat rectangle centered on the origin. */
export const plane = (width = 1, height = 1): Shape => ({ kind: 'plane', width, height })
/** A flat disc centered on the origin. An innerRadius makes it a ring. */
export const disc = ({ radius = 1, innerRadius = 0, segments = 32 } = {}): Shape => ({
  kind: 'disc',
  radius,
  innerRadius,
  segments,
})
