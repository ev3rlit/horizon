import { fail } from '../../ir/fault'
import type { Plan } from '../../ir/types'

/** An optional terrain caster must write every selected sun cascade exactly once.
 * Defining terrain without its caster is allowed, e.g. for a receiver-only ground. */
export function validateCasterLayers(plan: Plan): void {
  const id = 'terrain.shadows'
  if (!plan.document.features.some((feature) => feature.id === id)) return
  const map = plan.resources.find(({ resource }) => resource.id === 'shadow.cascades')?.resource
  const expected = map?.kind === 'texture' ? (map.size.depth ?? 1) : 0
  const layers = plan.passes.flatMap(({ pass, feature }) =>
    feature === id && pass.type === 'raster' && pass.depth?.resource === 'shadow.cascades'
      ? [pass.depth.layer ?? 0]
      : [],
  )
  if (
    !expected ||
    layers.length !== expected ||
    new Set(layers).size !== expected ||
    layers.some((index) => !Number.isInteger(index) || index < 0 || index >= expected)
  )
    fail(
      'casterLayers',
      [id, 'cascades'],
      'Terrain casters must cover every sun cascade exactly once.',
      { feature: id, expected, layers },
    )
}
