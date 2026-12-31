/** Linear-light means. Variances describe the mean, undefined statistically at one sample.
 * A miss has depth zero and both IDs -1. Invalid previous-pixel coordinates use NaN. */
export type RawFilm = {
  width: number
  height: number
  key: string
  spp: number
  emission: Float32Array
  direct: Float32Array
  indirect: Float32Array
  varianceDirect: Float32Array
  varianceIndirect: Float32Array
  depth: Float32Array
  normal: Float32Array
  instance: Int32Array
  material: Int32Array
  albedo: Float32Array
  roughness: Float32Array
  motion?: Float32Array
}
export type Film = RawFilm & { counts: Uint32Array; radiance: Float32Array; paths: number }
export type Device = GPUDevice | WebGL2RenderingContext
export type Backend = 'webgpu' | 'webgl2'
export type Tile = { x: number; y: number; width: number; height: number }
export type Batch = {
  tile: Tile
  first: number
  count: number
  maxBounces: number
  seed: number
  guides: boolean
}
export type Dispatch = {
  (request: Batch): Promise<Float32Array>
  /** Same ordered reductions as individual dispatches, with one bounded transfer. */
  bundle?(requests: readonly Batch[]): Promise<readonly Float32Array[]>
}
export type Usage = {
  uploads: number
  submissions: number
  /** Offline trace / guide dispatches and CPU readbacks, excluding reconstruction. */
  dispatches?: number
  readbacks?: number
  bytes: number
  builds: number
  triangles: number
}
