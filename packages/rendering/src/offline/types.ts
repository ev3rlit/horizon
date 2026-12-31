import type { RenderWorld, Vec3, ViewCamera, Surface } from '../scene/types'
export type { RenderWorld, Vec3, ViewCamera, Surface }
export type UV = readonly [number, number]
export type Point = { position: Vec3; rest: Vec3; normal: Vec3; uv: UV; edgeM: number }
export type Hit = Point & {
  t: number
  geometric: Vec3
  instance: number
  triangle: number
  surface: Surface
  sourceTriangle?: number
  barycentric?: Vec3
  sourceBarycentric?: Vec3
  restNormal?: Vec3
  tangentSign?: number
  uvPerM?: number
}
export type Height = {
  bounds: readonly [number, number]
  sample: (point: Point) => number
  maxEdgeM: number
  /** Fixed rest-space filter width in metres. Omit to sample a point. */
  widthM?: number
  /** Publish the distance to a rest-space panel boundary in the red vertex channel. */
  edgeColor?: boolean
  /** Bound on the second directional derivatives of the displacement vector, per metre. */
  curvatureBound?: number
}
export type GeometryOptions = {
  heights?: ReadonlyMap<string, Height>
  maxTriangles?: number
  /** All exposures and adjacent views that must share a cut. */
  views?: readonly { camera: ViewCamera; size: UV }[]
}
export type Face = {
  a: Vec3
  b: Vec3
  c: Vec3
  normal: Vec3
  area: number
  surface: Surface
  instance: number
  triangle: number
  point: (u: number, v: number) => Hit
}
export type Geometry = {
  world: RenderWorld
  triangles: number
  intersect: (origin: Vec3, direction: Vec3, min: number, max: number) => Hit | null
  faces: (select: (s: Surface) => boolean) => Iterable<Face>
  face?: (instance: number, triangle: number) => Face
}
export type Shading = {
  base: Vec3
  roughness: number
  metallic: number
  alpha: number
  emission: Vec3
  normal: Vec3
  diffuse?: boolean
  doubleSided?: boolean
}
export type Shade = (hit: Hit, widthM: number) => Shading
export type Layers = { emission: Vec3; direct: Vec3; indirect: Vec3 }
export type Center = { depth: number; normal: Vec3; instance: number }
export type Integrator = {
  sample: (x: number, y: number, index: number) => Layers
  center: (x: number, y: number) => Center
}
/** Relative sample counts per active group. These affect only the sampling law. */
export type LightGroups = Readonly<{ sky: number; lights: number; emitters: number }>
export type TraceOptions = {
  groups?: LightGroups
  skyActive?: boolean
  camera: ViewCamera
  width: number
  height: number
  seed: number
  time: number
  frame?: number
  shutter?: number
  maxBounces: number
  sky: (direction: Vec3) => Vec3
  emits: (s: Surface) => boolean
  lens?: { focusM: number; sensorHeightM: number }
}
