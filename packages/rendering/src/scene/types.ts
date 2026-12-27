/** What a renderer needs to know about a world. The simulation extracts it and never
 * learns who draws it; several views and several renderers may read the same one.
 * Positions are 64-bit metres and are made relative to a camera cell on upload. */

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
  /** Upload this mesh in the same submission as its first draw, for atomic replacements. */
  upload?: 'immediate'
}>

export type TextureData = Readonly<{
  id: string
  width: number
  height: number
  /** `color` is sRGB encoded; `data` is linear. */
  encoding: 'color' | 'data'
  pixels: Uint8Array
}>

/** Data for the material program `program`. Unset values use the glTF defaults. */
export type Surface = Readonly<{
  id: string
  program: string
  baseColor?: readonly [number, number, number, number]
  metallic?: number
  roughness?: number
  /** cd/m^2 */
  emissive?: Vec3
  normalScale?: number
  occlusion?: number
  alphaCutoff?: number
  textures?: Readonly<
    Partial<
      Record<'baseColor' | 'normal' | 'metallicRoughness' | 'occlusion' | 'emissive' | 'height', string>
    >
  >
  /** Free numbers for custom programs. */
  extra?: readonly number[]
}>

export type Instance = Readonly<{
  id: string
  mesh: string
  surface: string
  position: Vec3
  rotation?: Quaternion
  scale?: Vec3 | number
  tags?: readonly string[]
  castShadow?: boolean
}>

/** Lights shine along `direction`. Colours are linear and scale the intensity. `candela` is the
 * intensity towards a distant observer who faces the light, so a larger light is dimmer per area
 * and gives the same illuminance from afar. */
export type Light =
  | Readonly<{
      kind: 'directional'
      id: string
      direction: Vec3
      color: Vec3
      illuminance: number
      angularRadius?: number
    }>
  | Readonly<{
      kind: 'point'
      id: string
      position: Vec3
      color: Vec3
      candela: number
      range: number
      /** Makes it a glowing sphere of this radius, m. */
      radius?: number
    }>
  | Readonly<{
      kind: 'spot'
      id: string
      position: Vec3
      direction: Vec3
      color: Vec3
      candela: number
      range: number
      inner: number
      outer: number
      /** Makes it a glowing sphere of this radius behind its cone, m. */
      radius?: number
    }>
  /** A glowing rectangle, equally bright from every direction in front of it. */
  | Readonly<{
      kind: 'rectangle'
      id: string
      /** Its centre. */
      position: Vec3
      direction: Vec3
      /** Along its width. Only the part perpendicular to `direction` counts. */
      right: Vec3
      /** m */
      width: number
      height: number
      color: Vec3
      candela: number
      range: number
    }>

/** A place whose surroundings are captured, for reflections and light inside of a box. */
export type ReflectionProbe = Readonly<{
  id: string
  /** Where it is captured from. */
  position: Vec3
  /** Corners of the box whose walls the reflections come from, m. It is aligned with the world. */
  minimum: Vec3
  maximum: Vec3
  /** Distance outside of the box over which it gives way to what surrounds it, m. */
  fade?: number
}>

export type RenderWorld = Readonly<{
  /** Resident candidates for a GPU-selected cut. Prepared by createVirtualGeometry. */
  virtualGeometry?: import('../virtual/gpu').VirtualFrame
  /** Optional per-instance samples, prepared by deformWorld. The host commits them per view. */
  deformations?: import('./deformation').Deformations
  id: string
  /** Changes whenever anything below does. Replace changed entries instead of editing them:
   * the renderer compares them by identity. */
  revision: number
  meshes: readonly Mesh[]
  textures: readonly TextureData[]
  surfaces: readonly Surface[]
  instances: readonly Instance[]
  lights: readonly Light[]
  probes?: readonly ReflectionProbe[]
  /** Values that features read as inputs, e.g. `weather.rain`. */
  environment: Readonly<Record<string, number | readonly number[]>>
}>

type CameraBody = Readonly<{
  position: Vec3
  rotation: Quaternion
  near: number
  /** Aperture in f-stops, shutter in s and ISO; they define a manual exposure. */
  aperture?: number
  shutter?: number
  iso?: number
  focus?: number
}>

/** Backwards-compatible perspective input. Vertical field of view is in radians. */
export type Camera = CameraBody & Readonly<{ projection?: 'perspective'; fov: number }>
/** Constant vertical span in metres, finite reversed depth. */
export type OrthographicCamera = CameraBody &
  Readonly<{ projection: 'orthographic'; height: number; far: number; fov?: never }>
export type ViewCamera = Camera | OrthographicCamera
