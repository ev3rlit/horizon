import type { Feature, Vec3 } from '../../../../src/engine/world'
import type { DocumentState } from './edit'

export type Axis = 0 | 1 | 2
export const axes = [0, 1, 2] as const
export function origin(feature: Feature) {
  return feature.kind === 'spire'
    ? feature.base
    : feature.kind === 'halo'
      ? feature.center
      : feature.path[0]
}
export const anchorName = (feature: Feature) =>
  feature.kind === 'spire' ? 'base' : feature.kind === 'halo' ? 'center' : 'path'
export function pivotOf(feature: Feature): Vec3 {
  if (feature.kind === 'halo') return feature.center
  if (feature.kind === 'viaduct') return feature.path[Math.floor(feature.path.length / 2)]
  const [x, y, z] = feature.base
  return [x, y + feature.height * 0.6, z]
}
export function beginPosition({ id: document, revision }: DocumentState, feature: Feature) {
  const start: Vec3 = [...origin(feature)]
  return {
    id: feature.id!,
    document,
    revision,
    property: anchorName(feature),
    start,
    values: start.map(String) as [string, string, string],
  }
}
export type Motion = ReturnType<typeof beginPosition>
export function displacement(draft: Motion): Vec3 {
  return draft.values.map((s, i) => (s.trim() ? Number(s) - draft.start[i] : NaN)) as Vec3
}
export function positionChange(draft: Motion) {
  const { document, revision, id } = draft
  return { kind: 'translate' as const, document, revision, id, unit: 'm', by: displacement(draft) }
}
