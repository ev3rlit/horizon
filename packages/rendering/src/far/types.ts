import type { Feature } from '../ir/types'
import type { Plan } from '../ir/types'
export type Id = string
export type Pair = readonly [number, number]
export type Vec3 = readonly [number, number, number]
export type Named = { readonly id: Id }
export type Sampling = Named & {
  seed: number
  spatial: 'grid' | 'white' | 'blue'
  temporal: 'fixed' | 'stbn'
  sequence: Id
}
export type Coverage = Named &
  (
    | { mode: 'opaque' }
    | { mode: 'cutout'; mip: 'threshold' }
    | { mode: 'hashed' | 'stochastic'; mip: 'area'; samples: Id }
  )
export type Appearance = Named & {
  material: Id
  normals: 'length' | 'slopeMoments'
  micro: 'normal' | 'displaced'
  samples: Id
  lighting: 'all' | 'importance'
  glints: boolean
}
export type Group = Named & {
  source: Id
  appearance: Id
  coverage: Id
  proxy: boolean
  protect: 'none' | 'silhouette' | 'individual'
  errorPx: number
  maxCoverDelta: number
  maxLightDelta: number
}
export type Volume = Named & { group: Id; brick: 8 | 16; directions: 16 | 64 }
export type Picture = Named & { group: Id; texels: 64 | 128 | 256; layers: 1 | 2 }
export type Clip = Named & {
  source: Id
  appearance: Id
  stepM: number
  levels: number
  quads: 128 | 256 | 512
  errorPx: number
}
export type FarFrame = {
  cellM: number
  maxLeaf: number
  history: 'off' | 'local'
  transition: 'step' | 'dither' | 'stochastic'
  frames: number
  samples: Id
}
export type Roles = {
  frame: FarFrame
  sampling: Sampling
  coverage: Coverage
  appearance: Appearance
  group: Group
  voxel: Volume
  impostor: Picture
  clipmap: Clip
}
export type Makers = { readonly [K in keyof Roles]: (data: Readonly<Roles[K]>) => Feature }
export type Route = 'direct' | 'compute' | 'hardware' | 'tiles'
export type Form = 'original' | 'trianglePage' | 'proxy' | 'voxel' | 'impostor' | 'ring'
export type Consumer = 'main' | 'aux' | 'shadow' | 'reflection' | 'probe'
export type FarPlan = Readonly<{
  version: 1
  roles: readonly { id: Id; role: keyof Roles; featureIndex: number; dependencies: readonly number[] }[]
  uses: readonly {
    owner: number
    form: Form
    consumer: Consumer
    route: Route
    passes: readonly Id[]
    resources: readonly Id[]
  }[]
  requiredSources: readonly { key: Id; kind: 'placements' | 'ground' | 'samples' }[]
  rejected: readonly { id: Id; reason: string }[]
}>
export type Linked = Plan & { readonly far: FarPlan }
