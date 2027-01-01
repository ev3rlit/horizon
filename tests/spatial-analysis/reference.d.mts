import type { MaterialSampleSet } from '@everlight/rendering/material'
export function captures(
  set: MaterialSampleSet,
  shape: 'plane' | 'sphere',
  alpha?: ArrayLike<number>,
): {
  width: number
  height: number
  mask: Uint8Array
  diffuse: Float32Array
  directional: Float32Array
  hdri: Float32Array
}
export const id: 'concrete_debris'
export function referenceFixture(asset?: string): {
  set: MaterialSampleSet & { heightM: Float32Array; normal: Float32Array; roughness: Float32Array }
  commit: string
  bytes: number
}
