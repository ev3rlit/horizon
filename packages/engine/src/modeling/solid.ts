import type { Affine } from './compile.js'
import type { XYZ } from './schema.js'

/** Stable source path. Derived keys embed the keys of the elements they came from. */
export type ElementKey = readonly (string | ElementKey)[]
export type CornerUV = readonly [number, number]
/** One outward loop in local space. UVs are per corner, not per shared vertex. */
export type SolidFace = Readonly<{
  key: ElementKey
  vertices: readonly number[]
  uv: readonly CornerUV[]
  /** Shading values follow the oriented loop. Geometric queries always use positions. */
  cornerNormals?: readonly XYZ[]
  chart?: Readonly<{ source: string; patch: string; parameters: readonly CornerUV[] }>
  material?: string
  role?: string
  parents?: readonly ElementKey[]
}>
export type Solid = Readonly<{
  vertices: readonly XYZ[]
  faces: readonly SolidFace[]
  vertexKeys?: readonly ElementKey[]
}>
/** Placement and part attributes are independent of the shared local shape. */
export type SolidPart = Readonly<{
  id: string
  solid: Solid
  deformation?: import('./deform.js').PartDeformation
  matrix: Affine
  color: string
  role?: string
  /** Site paths from the outermost repetition to the original prototype. */
  placements?: readonly (readonly string[])[]
}>
