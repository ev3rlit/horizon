import type { Camera, Mesh, Vec3 } from '../scene/types'

/** One independently decodable mesh. Children together replace exactly its entire footprint. */
export type GeometryPage = Readonly<{
  id: string
  /** Local-space bounds over the original patch, including its descendants. */
  center: Vec3
  radius: number
  /** Object-space simplification error in metres. Zero on full-detail leaves. */
  error: number
  children: readonly string[]
  /** Encoded length and FNV-1a checksum of the payload. */
  bytes: number
  triangles: number
  hash: number
}>

/** The root uses the original mesh id. All page ids are unique within a source. */
export type VirtualMesh = Readonly<{
  id: string
  root: string
  pages: readonly GeometryPage[]
}>

/** A static mesh library with an always-available proxy for each asset. */
export type GeometrySource = Readonly<{
  meshes: readonly VirtualMesh[]
  roots: readonly Mesh[]
  load: (page: GeometryPage, signal: AbortSignal) => Promise<Mesh>
}>

export type GeometryView = Readonly<{
  camera: Camera
  /** Size of the internal render target in pixels. */
  size: readonly [number, number]
}>
