export type Vec3 = readonly [number, number, number]
export type Quaternion = readonly [number, number, number, number]

export type Mesh = Readonly<{
  id: string
  positions: Float32Array
  normals: Float32Array
  /** xyz and handedness. Derived from the UVs when absent. */
  tangents?: Float32Array
  /** The first row of a texture is at v = 0, as in glTF. */
  uvs?: Float32Array
  /** Linear rgba. */
  colors?: Float32Array
  indices: Uint32Array
  /** Coarser index lists over the same vertices, with their error in metres. */
  levels?: readonly Readonly<{ indices: Uint32Array; error: number }>[]
  /** Lets far instances show a picture of the mesh instead, if a feature makes one. */
  impostor?: boolean
}>
