import type { DocumentPart } from '@everlight/rendering'
import type {
  Camera,
  TextureData,
  Mesh,
  Instance,
  Surface,
  Light,
  ReflectionProbe,
  Vec3,
  Quaternion,
  VirtualGeometry,
  GeometryPolicy,
  RenderScene,
} from '@everlight/rendering/host'
export type {
  TextureData,
  Mesh,
  Instance,
  Surface,
  Light,
  ReflectionProbe,
  Vec3,
  Quaternion,
  RenderScene,
}
/** Gallery zoom, picking and virtual geometry use a perspective lens. */
export type GalleryScene = RenderScene & { readonly camera: Camera }
export type Frame = {
  eye: Vec3
  target: Vec3
  fov?: number
  instances: Instance[]
  instanceGroups?: readonly (readonly Instance[])[]
  surfaces: Surface[]
  meshes?: Mesh[]
  textures?: TextureData[]
  materials?: readonly DocumentPart[]
  scans?: boolean
  lights?: Light[]
  probes?: ReflectionProbe[]
  sun?: Vec3
  lux?: number
  metrics: Record<string, string | number>
  /** Available action at the current location, from Demo.actions. */
  interaction?: string
  note?: string
  scene?: GalleryScene
  detail?: { mode: 'full' | 'roots' | 'adaptive'; damaged: boolean; inspect: boolean; empty: boolean }
  geometry?: { stream: VirtualGeometry; policy: GeometryPolicy }
  mode?: {
    ambient?: boolean
    ao?: boolean
    fog?: boolean
    bounces?: number
    irradiance?: boolean
    clouds?: boolean
    temporal?: boolean
    reflection?: boolean
    stylize?: boolean
  }
  environment?: Record<string, number | readonly number[]>
  iso?: number
  reverse?: boolean
  reject?: boolean
  budget?: number
  secondary?: { eye: Vec3; target: Vec3; fov?: number }
  scale?: [number, number]
  cut?: boolean
}
export type Input = {
  dt: number
  time: number
  keys: ReadonlySet<string>
  action?: string
  /** Camera rotation delta in radians, positive to the right and upwards. */
  look?: readonly [number, number]
  /** Natural log of the incremental magnification. */
  zoom?: number
  pointer?: {
    x: number
    y: number
    aspect?: number
    /** The last view presented when the normalized top-left click was recorded. */
    camera?: Pick<Frame, 'eye' | 'target' | 'fov'>
  }
}
export type Demo = {
  id: number
  title: string
  subtitle: string // Korean, one sentence task
  actions: readonly string[] // Korean button labels, numbered 1-9, sent as input.action
  hint?: string
  create: () => (input: Input) => Frame
  temporal?: boolean
  /** This scene owns movement and view rotation. The gallery still handles the lens. */
  navigation?: 'scene'
}
