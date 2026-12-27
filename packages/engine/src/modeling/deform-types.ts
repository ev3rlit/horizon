import type { RigPlan } from '../animation/rig.js'
import type { Affine } from './compile.js'
import type { XYZ } from './schema.js'
import type { ElementKey, Solid } from './solid.js'

export type ModelAssetRef = Readonly<{ asset: string; version: string }>
export type ModelDriver = Readonly<{ id: string; unit: 'm/s'; clock: 'tick' }>
export type VertexWeights = Readonly<{
  vertex: ElementKey
  influences: readonly Readonly<{ joint: string; weight: number }>[]
}>
/** Only the host resolves references. This snapshot cannot open files or execute project callbacks. */
export type ModelAssets = Readonly<{
  shapes?: Readonly<
    Record<
      string,
      Readonly<{
        version: string
        space: 'local'
        unit: 'm'
        usage: 'surface' | 'solid'
        solid: Solid
        color?: string
        attachments?: Readonly<Record<string, ElementKey>>
      }>
    >
  >
  rigs?: Readonly<Record<string, Readonly<{ version: string; rig: unknown }>>>
  weights?: Readonly<
    Record<
      string,
      Readonly<{
        version: string
        /** Require the same asset revision for an imported shape, even when vertex names agree. */
        shape?: ModelAssetRef
        rows: readonly VertexWeights[]
      }>
    >
  >
}>
export type SculptBrush = Readonly<{
  id: string
  input: string
  keys: readonly ElementKey[]
  center: XYZ
  radius: number
  delta: XYZ
  falloff: 'quadratic'
}>
export type ModelSkin = Readonly<{
  id: string
  input: string
  rig: ModelAssetRef
  weights: ModelAssetRef
  driver: ModelDriver
}>
export type SkinBinding = ModelSkin &
  Readonly<{
    matrix: Affine
    plan: RigPlan
    bind: Solid
    /** Joint-local rest coordinates after applying the pre-bind placement and inverse bind. */
    rows: readonly (readonly Readonly<{ index: number; weight: number; point: XYZ }>[])[]
  }>
export type PartDeformation = Readonly<{
  usage: 'surface' | 'solid'
  asset?: ModelAssetRef & { readonly id: string }
  attachments?: Readonly<Record<string, ElementKey>>
  sculpt?: Readonly<{
    id: string
    owner: string
    original: Solid
    changedVertices: readonly ElementKey[]
    changedFaces: readonly ElementKey[]
  }>
  skin?: SkinBinding
}>
