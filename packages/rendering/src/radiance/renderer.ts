/** Lower one field to the engine's existing surface and light roles. @module */
import type { Vec3 } from '../engine'
import { skyBackground } from '../features/lighting/environment'
import { localShadows } from '../features/shadow'
import { freeze } from '../ir/data'
import { fail } from '../ir/fault'
import * as lighting from '../lighting'
import { transport } from '../lighting/policy'
import { render } from '../render'
import type { Light } from '../scene/types'
import { axes, black, emitter, type Emitter } from './field'
export { session } from './renderer-session'

/** The same one-sided Lambertian source, seen directly in cd/m² or integrated in cd.
 * Geometry uses the returned centre, normal, width axis and full side lengths. */
export function panel(source: Emitter) {
  const parsed = emitter.parse(source)
  const { id, position, width, height, range, luminance } = parsed
  const { n, u } = axes(parsed)
  // Rec. 709 relative luminance. Difference form preserves neutral values exactly.
  const [r, g, b] = luminance
  const y = g + (r - g) * 0.2126 + (b - g) * 0.0722
  const candela = y * width * height
  if (!Number.isFinite(Math.fround(candela)))
    fail('radiance.panel', ['emitter', id], 'Frontal intensity exceeds the packed range.')
  const color: Vec3 = y === 0 ? black : [r / y, g / y, b / y]
  const light = {
    kind: 'rectangle',
    id,
    position,
    direction: n,
    right: u,
    width,
    height,
    range,
    color,
    candela,
  } as const satisfies Light
  return freeze({ light, emissive: luminance })
}

/** A stable, world-ordered capture prefix. Moving lights are live at the visible surface only. */
export function bindings(stable: readonly Light[], moving: readonly Light[] = []) {
  const lights = [...stable, ...moving]
  if (new Set(lights.map((l) => l.id)).size !== lights.length)
    fail('radiance.bindings', ['lights'], 'Duplicate light identity.')
  if (moving.some((l) => l.kind === 'directional'))
    fail('radiance.bindings', ['moving'], 'The captured sun must be stable.')
  return { lights, captureLights: stable.map((l) => l.id) } as const satisfies lighting.Bindings
}

export type PolicyOptions = Readonly<{
  /** Reuse the engine's virtualized surface GI. */
  gi?: boolean
  /** Reuse receiver history when GI is enabled. */
  history?: boolean
  /** Capture rough reflected light at other surfaces. Disable for an independent reflection provider. */
  reflection?: boolean
  /** Number of local shadow owners, or 0 for explicitly unoccluded local lighting. */
  shadows?: number
  /** Keep the scene's atmosphere and compositing, or use the fixed frame's analytic sky. */
  atmosphere?: 'source' | 'gradient'
}>

/** Composable like lighting.direct(). No new renderer, scene or device is allocated here. */
export function policy({
  gi = false,
  history = true,
  reflection = true,
  shadows = 0,
  atmosphere = 'gradient',
}: PolicyOptions = {}) {
  return render.define(
    'radiance.policy',
    gi ? lighting.virtualized() : lighting.direct(),
    transport({ atmosphere }),
    ...(gi && !history ? [render.remove(lighting.history.id, 'feature')] : []),
    ...(gi && !reflection ? [render.remove(lighting.reflection.id, 'feature')] : []),
    ...(atmosphere === 'source'
      ? [render.remove(lighting.gradient.id, 'feature'), render.remove(skyBackground.id, 'feature')]
      : []),
    ...(shadows === 0
      ? []
      : [localShadows({ lights: shadows, updates: Math.min(24, shadows * 6), missing: 'blocked' })]),
  )
}
